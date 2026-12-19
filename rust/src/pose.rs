use super::{lerp, Vec3};
use std::cell::RefCell;

#[derive(Clone, Copy)]
struct Landmark {
    point: Vec3,
    visibility: f32,
}

impl Landmark {
    fn read(values: &[f32], i: usize, aspect: f32, mirrored: bool) -> Self {
        let i = i * 4;
        let sign = if mirrored { -1.0 } else { 1.0 };
        Self {
            point: Vec3(
                (values[i] - 0.5) * sign * 2.0 * aspect,
                (0.5 - values[i + 1]) * 2.0,
                -values[i + 2],
            ),
            visibility: values[i + 3],
        }
    }

    fn visible(self, threshold: f32) -> bool {
        self.point.0.is_finite() && self.visibility > threshold
    }

    fn scale_z(self, scale: f32) -> Self {
        Self {
            point: Vec3(self.point.0, self.point.1, self.point.2 * scale),
            ..self
        }
    }
}

struct Pose {
    input: [f32; 32],
    output: [f32; 72],
}

impl Pose {
    fn extract(
        &mut self,
        aspect: f32,
        mirrored: bool,
        has_ref: bool,
        ratio: f32,
        sign: f32,
    ) -> bool {
        let landmarks: [Landmark; 8] =
            std::array::from_fn(|i| Landmark::read(&self.input, i, aspect, mirrored));
        let [a, b, c, d, e, f, g, h] = landmarks;
        let (sh_l, sh_r, el_l, el_r, wr_l, wr_r, hip_l, hip_r) = if mirrored {
            (a, b, c, d, e, f, g, h)
        } else {
            (b, a, d, c, f, e, h, g)
        };
        if !sh_l.point.0.is_finite() || !sh_r.point.0.is_finite() {
            return false;
        }

        let delta = sh_r.point - sh_l.point;
        let sh_proj = delta.0.hypot(delta.1);
        let raw_z_scale = (aspect * 1.15).max(1.15);
        let raw_z_diff = delta.2 * raw_z_scale;
        let sh_mid = (sh_l.point + sh_r.point) * 0.5;
        let raw_hip_y = if hip_l.visible(0.25) && hip_r.visible(0.25) {
            (hip_l.point.1 + hip_r.point.1) * 0.5
        } else {
            sh_mid.1 - 0.52
        };
        let approx_torso = (sh_mid.1 - raw_hip_y).abs().max(0.22);
        let mut ref_ratio = if has_ref { ratio } else { 0.72 };
        let mut yaw_sign = if has_ref {
            sign
        } else if raw_z_diff >= 0.0 {
            1.0
        } else {
            -1.0
        };
        if has_ref {
            let measured = (sh_proj / approx_torso).clamp(0.64, 0.84);
            if sh_proj > approx_torso * 0.66 * 0.88 {
                ref_ratio = lerp(ref_ratio, measured, 0.12);
            }
            if raw_z_diff.abs() > 0.03 {
                yaw_sign = if raw_z_diff >= 0.0 { 1.0 } else { -1.0 };
            }
        }
        let raw_width = Vec3(delta.0, delta.1, raw_z_diff).length();
        let shoulder_width = raw_width.max(approx_torso * ref_ratio).max(0.16);
        let cos_yaw = (delta.0 / shoulder_width).clamp(-1.0, 1.0);
        let sin_foreshorten = yaw_sign * (1.0 - cos_yaw * cos_yaw).max(0.0).sqrt();
        let sin_z = (raw_z_diff / shoulder_width).clamp(-1.0, 1.0);
        let blend = if cos_yaw.abs() > 0.78 { 0.15 } else { 0.72 };
        let sin_yaw = lerp(sin_z, sin_foreshorten, blend);
        let z_scale = (shoulder_width * 1.25).max(raw_z_scale * 0.42);
        let sh_l = sh_l.scale_z(z_scale);
        let sh_r = sh_r.scale_z(z_scale);
        let sh_mid = (sh_l.point + sh_r.point) * 0.5;
        let default_torso = shoulder_width * 1.44;
        let safe_hip_l = if hip_l.visible(0.25) {
            hip_l.scale_z(z_scale).point
        } else {
            Vec3(
                sh_l.point.0 + delta.0 * 0.12,
                sh_l.point.1 - default_torso,
                sh_l.point.2,
            )
        };
        let safe_hip_r = if hip_r.visible(0.25) {
            hip_r.scale_z(z_scale).point
        } else {
            Vec3(
                sh_r.point.0 - delta.0 * 0.12,
                sh_r.point.1 - default_torso,
                sh_r.point.2,
            )
        };
        let hip_mid = (safe_hip_l + safe_hip_r) * 0.5;
        let torso = hip_mid - sh_mid;
        let torso_height = torso.length().max(shoulder_width * 1.15);
        let right = Vec3(cos_yaw, delta.1 / shoulder_width, sin_yaw);
        let right = right * (1.0 / right.length().max(1e-4));
        let down = torso * (1.0 / torso.length().max(1e-4));
        let forward = down.cross(right);
        let forward = forward * (1.0 / forward.length().max(1e-4));

        let safe_arm = |sh: Vec3, el: Landmark, wr: Landmark, sign: f32| {
            let upper = shoulder_width * 0.66;
            let fore = shoulder_width * 0.6;
            let elbow = if el.visible(0.3) {
                el.scale_z(z_scale)
            } else {
                Landmark {
                    point: sh
                        + right * (sign * upper * 0.34)
                        + Vec3(down.0 * upper * 0.9, down.1 * upper * 0.9, 0.02),
                    visibility: f32::NAN,
                }
            };
            let wrist = if wr.visible(0.3) {
                wr.scale_z(z_scale)
            } else {
                let direction = right * (sign * fore * 0.2) + down * (fore * 0.92);
                Landmark {
                    point: elbow.point + Vec3(direction.0, direction.1, 0.03),
                    visibility: f32::NAN,
                }
            };
            let bi1 = sh.lerp(elbow.point, 0.33);
            let bi2 = sh.lerp(elbow.point, 0.67);
            (bi1, bi2, elbow, wrist)
        };
        let (bi_l1, bi_l2, el_l, wr_l) = safe_arm(sh_l.point, el_l, wr_l, -1.0);
        let (bi_r1, bi_r2, el_r, wr_r) = safe_arm(sh_r.point, el_r, wr_r, 1.0);
        let missing = f32::NAN;
        let points = [
            (sh_l.point, sh_l.visibility),
            (sh_r.point, sh_r.visibility),
            (safe_hip_l, missing),
            (safe_hip_r, missing),
            (bi_l1, missing),
            (bi_l2, missing),
            (el_l.point, el_l.visibility),
            (wr_l.point, wr_l.visibility),
            (bi_r1, missing),
            (bi_r2, missing),
            (el_r.point, el_r.visibility),
            (wr_r.point, wr_r.visibility),
            (sh_mid, missing),
            (hip_mid, missing),
            (right, missing),
            (down, missing),
            (forward, missing),
        ];
        for (i, (point, visibility)) in points.into_iter().enumerate() {
            self.output[i * 4..i * 4 + 4].copy_from_slice(&[point.0, point.1, point.2, visibility]);
        }
        self.output[68..].copy_from_slice(&[shoulder_width, torso_height, ref_ratio, yaw_sign]);
        true
    }
}

thread_local! {
    static POSE: RefCell<Pose> = const { RefCell::new(Pose { input: [0.0; 32], output: [0.0; 72] }) };
}

/// Returns the pose input buffer address.
#[no_mangle]
pub extern "C" fn pose_input() -> *mut f32 {
    POSE.with(|pose| pose.borrow_mut().input.as_mut_ptr())
}

/// Returns the last extracted body rig buffer address.
#[no_mangle]
pub extern "C" fn pose_output() -> *mut f32 {
    POSE.with(|pose| pose.borrow_mut().output.as_mut_ptr())
}

/// Derives the 3D body rig from MediaPipe's landmarks and shoulder reference state.
#[no_mangle]
pub extern "C" fn extract_pose(
    aspect: f32,
    mirrored: bool,
    has_ref: bool,
    ratio: f32,
    sign: f32,
) -> bool {
    POSE.with(|pose| {
        pose.borrow_mut()
            .extract(aspect, mirrored, has_ref, ratio, sign)
    })
}

//! Sewn garment simulation with extended position based dynamics (XPBD).
//!
//! Distances use the screen scale of the pose. Masses, gravity and stiffness use SI units,
//! with the shoulder width representing `SHOULDER_METERS`.

use super::{lerp, Vec3};
use std::cell::RefCell;

const SHOULDER_METERS: f32 = 0.36;
const SUBSTEPS: usize = 12;
const MAX_SUBSTEPS: usize = 28;
const PARAMS: usize = 8;
const POSE_VALUES: usize = 33;
const SETTINGS: usize = 18;
const ATTACHED: u32 = 1;
const RIBBED: u32 = 2;
const MAX_STRETCH: f32 = 1.02;

/// Body half-width and half-depth in shoulder widths, by torso heights below the shoulders.
const TORSO: [(f32, f32, f32); 11] = [
    (-0.30, 0.135, 0.135),
    (-0.16, 0.14, 0.14),
    (-0.07, 0.21, 0.15),
    (0.02, 0.43, 0.22),
    (0.25, 0.45, 0.285),
    (0.55, 0.395, 0.25),
    (0.85, 0.44, 0.275),
    (1.00, 0.46, 0.285),
    (1.25, 0.45, 0.27),
    (2.00, 0.36, 0.22),
    (2.80, 0.27, 0.18),
];
const SHOULDER_RADIUS: f32 = 0.112;
const ELBOW_RADIUS: f32 = 0.092;
const WRIST_RADIUS: f32 = 0.07;

#[derive(Clone, Copy, Default)]
struct Arm {
    shoulder: Vec3,
    elbow: Vec3,
    wrist: Vec3,
}

#[derive(Clone, Copy, Default)]
struct Body {
    center: Vec3,
    right: Vec3,
    down: Vec3,
    forward: Vec3,
    arms: [Arm; 2],
    size: f32,
    height: f32,
}

impl Body {
    fn read(values: &[f32], size: f32, height: f32) -> Self {
        let p = |i| Vec3::read(values, i);
        let arm = |i| Arm {
            shoulder: p(i),
            elbow: p(i + 1),
            wrist: p(i + 2),
        };
        Self {
            center: p(0),
            right: p(1),
            down: p(2),
            forward: p(3),
            arms: [arm(4), arm(7)],
            size,
            height,
        }
        .orthogonal()
        .join_arms()
    }

    /// Tracked depth is noisy. Puts each shoulder at the depth of the torso without moving
    /// the arm on screen, where its position is reliable.
    fn join_arms(mut self) -> Self {
        for (arm, sign) in self.arms.iter_mut().zip([-1.0, 1.0]) {
            let depth = self.center.2 + self.right.2 * (sign * 0.5 * self.size);
            let shift = Vec3(0.0, 0.0, depth - arm.shoulder.2);
            arm.shoulder = arm.shoulder + shift;
            arm.elbow = arm.elbow + shift;
            arm.wrist = arm.wrist + shift;
        }
        self
    }

    fn orthogonal(mut self) -> Self {
        self.down = self.down.normalized();
        self.right = (self.right - self.down * self.right.dot(self.down)).normalized();
        self.forward = self.down.cross(self.right).normalized();
        self
    }

    /// Straight body with the arms lifted sideways, in which the garment was cut.
    fn pattern(size: f32, height: f32, arm_length: f32) -> Self {
        let arm = |sign: f32| {
            let shoulder = Vec3(sign * size * 0.5, 0.0, 0.0);
            let dir = Vec3(sign * 0.70, -0.71, 0.0);
            Arm {
                shoulder,
                elbow: shoulder + dir * (arm_length * 0.53),
                wrist: shoulder + dir * arm_length,
            }
        };
        Self {
            center: Vec3::default(),
            right: Vec3(1.0, 0.0, 0.0),
            down: Vec3(0.0, -1.0, 0.0),
            forward: Vec3(0.0, 0.0, 1.0),
            arms: [arm(-1.0), arm(1.0)],
            size,
            height,
        }
    }

    fn lerp(&self, other: &Self, t: f32) -> Self {
        let arm = |i: usize| Arm {
            shoulder: self.arms[i].shoulder.lerp(other.arms[i].shoulder, t),
            elbow: self.arms[i].elbow.lerp(other.arms[i].elbow, t),
            wrist: self.arms[i].wrist.lerp(other.arms[i].wrist, t),
        };
        Self {
            center: self.center.lerp(other.center, t),
            right: self.right.lerp(other.right, t),
            down: self.down.lerp(other.down, t),
            forward: self.forward.lerp(other.forward, t),
            arms: [arm(0), arm(1)],
            size: lerp(self.size, other.size, t),
            height: lerp(self.height, other.height, t),
        }
        .orthogonal()
    }

    fn world(&self, x: f32, below: f32, z: f32) -> Vec3 {
        self.center + self.right * x + self.down * below + self.forward * z
    }

    fn local(&self, p: Vec3) -> Vec3 {
        let d = p - self.center;
        Vec3(d.dot(self.right), d.dot(self.down), d.dot(self.forward))
    }

    /// Torso radii and their change per unit of distance down the body.
    fn torso_radii(&self, below: f32) -> (f32, f32, f32, f32) {
        let t = (below / self.height).clamp(TORSO[0].0, TORSO[TORSO.len() - 1].0 - 1e-3);
        let i = TORSO.windows(2).position(|w| t < w[1].0).unwrap_or(0);
        let (a, b) = (TORSO[i], TORSO[i + 1]);
        let f = (t - a.0) / (b.0 - a.0);
        let scale = self.size / ((b.0 - a.0) * self.height);
        (
            lerp(a.1, b.1, f) * self.size,
            lerp(a.2, b.2, f) * self.size,
            (b.1 - a.1) * scale,
            (b.2 - a.2) * scale,
        )
    }
}

/// Contact with the body: how deep a point is, the way out, and how the surface moved.
struct Contact {
    depth: f32,
    normal: Vec3,
    motion: Vec3,
}

fn torso_contact(p: Vec3, body: &Body, before: &Body, margin: f32) -> Option<Contact> {
    let l = body.local(p);
    if l.1 < TORSO[0].0 * body.height || l.1 > TORSO[TORSO.len() - 1].0 * body.height {
        return None;
    }
    let (rx, rz, slope_x, slope_z) = body.torso_radii(l.1);
    let (rx, rz) = (rx + margin, rz + margin);
    let e = ((l.0 / rx).powi(2) + (l.2 / rz).powi(2)).sqrt();
    if e >= 1.0 {
        return None;
    }
    let e = e.max(0.05);
    let gradient = Vec3(
        l.0 / (rx * rx * e),
        -(l.0 * l.0 * slope_x / rx.powi(3) + l.2 * l.2 * slope_z / rz.powi(3)) / e,
        l.2 / (rz * rz * e),
    );
    let steep = gradient.length().max(1e-4);
    let n = gradient * (1.0 / steep);
    let normal = body.right * n.0 + body.down * n.1 + body.forward * n.2;
    Some(Contact {
        depth: ((1.0 - e) / steep).min(body.size * 0.2),
        normal,
        motion: p - before.world(l.0, l.1, l.2),
    })
}

fn limb_contact(p: Vec3, now: [Vec3; 2], before: [Vec3; 2], radii: [f32; 2]) -> Option<Contact> {
    let axis = now[1] - now[0];
    let t = ((p - now[0]).dot(axis) / axis.dot(axis).max(1e-8)).clamp(0.0, 1.0);
    let offset = p - now[0].lerp(now[1], t);
    let distance = offset.length();
    let depth = lerp(radii[0], radii[1], t) - distance;
    if depth <= 0.0 || distance < 1e-6 {
        return None;
    }
    Some(Contact {
        depth,
        normal: offset * (1.0 / distance),
        motion: now[0].lerp(now[1], t) - before[0].lerp(before[1], t),
    })
}

/// Garment measurements for the current person and fit options.
#[derive(Clone, Copy, PartialEq, Default)]
struct Cut {
    width: f32,
    depth: f32,
    length: f32,
    flare: f32,
    sleeve: f32,
    sleeve_width: f32,
}

struct Settings {
    dt: f32,
    time: f32,
    size: f32,
    height: f32,
    arm: f32,
    wind: f32,
    density: f32,
    stiffness: [f32; 4],
    friction: f32,
    crinkle: f32,
    cut: Cut,
}

impl Settings {
    fn read(v: &[f32]) -> Self {
        Self {
            dt: v[0],
            time: v[1],
            size: v[2],
            height: v[3],
            arm: v[4],
            wind: v[5],
            density: v[6],
            stiffness: [v[7], v[7], v[8], v[9]],
            friction: v[10],
            crinkle: v[11],
            cut: Cut {
                width: v[12],
                depth: v[13],
                length: v[14],
                flare: v[15],
                sleeve: v[16],
                sleeve_width: v[17],
            },
        }
    }
}

struct Particle {
    part: u32,
    side: f32,
    across: f32,
    armhole: f32,
    height: f32,
    width: f32,
    along: f32,
    flags: u32,
}

impl Particle {
    fn reach(&self) -> f32 {
        if self.part > 0 {
            return 0.06 + 0.06 * self.along;
        }
        let edge = ((self.across.abs() - 0.6) / 0.3).clamp(0.0, 1.0);
        if self.height <= PIT {
            return lerp(lerp(0.05, 0.09, self.armhole), 0.06, edge);
        }
        let below = (self.height - PIT) / 0.45;
        lerp(0.09, 0.06, edge * (1.0 - below * 4.0).max(0.0)) + 0.42 * below * below + 0.12 * below
    }
}

const PIT: f32 = 0.34;
const SHOULDER_LINE: f32 = 0.175;

/// Position of a torso pattern point around the body, before the cloth settles.
fn place_torso(p: &Particle, body: &Body, cut: &Cut) -> Vec3 {
    use std::f32::consts::FRAC_PI_2;
    let s = body.size;
    let unit = body.height / 0.60;
    let q = p.armhole;
    let hem = ((p.height - 0.5) / 0.4).clamp(0.0, 1.0);
    let flare = lerp(1.0, cut.flare, hem);
    let around = lerp(p.across, (p.across * FRAC_PI_2).sin(), q);
    // Above the armpit the edge follows the armhole, from the shoulder tip to the chest.
    let tip = s * 0.57 * cut.width.max(0.94);
    let half = if q < 1.0 {
        lerp(tip, s * 0.55 * cut.width, q)
    } else {
        s * 0.55 * cut.width * p.width * flare
    };
    let depth = s * 0.36 * cut.depth * if q < 1.0 { 1.0 } else { p.width * flare };
    let z = depth * (q * FRAC_PI_2).sin() * (p.across * FRAC_PI_2 * lerp(0.35, 1.0, q * q)).cos();
    let mut below = (p.height - SHOULDER_LINE) * unit;
    if p.height > PIT {
        below = (PIT - SHOULDER_LINE) * unit + (p.height - PIT) * unit * cut.length;
    }
    below -= s * 0.02 * (1.0 - q) * p.across.abs();
    // The shoulders can tilt or lift on their own. The yoke follows them and the chest does not.
    let arm = &body.arms[usize::from(p.across > 0.0)];
    let lifted = arm.shoulder - body.world(p.across.signum() * s * 0.5, 0.0, 0.0);
    let fade = 1.0 - ((p.height - SHOULDER_LINE) / 0.24).clamp(0.0, 1.0);
    let weight = p.across.abs().min(1.0).powf(1.5) * fade * fade * (3.0 - 2.0 * fade);
    body.world(half * around, below, z * p.side) + lifted * weight
}

fn place_sleeve(p: &Particle, body: &Body, cut: &Cut, arm_length: f32) -> Vec3 {
    let armhole = place_torso(
        &Particle { part: 0, height: lerp(0.13, PIT, p.armhole), width: 1.0, along: 0.0, flags: 0, ..*p },
        body,
        cut,
    );
    let arm = &body.arms[(p.part - 1) as usize];
    let sign = if p.part == 1 { -1.0 } else { 1.0 };
    let upper = arm.elbow - arm.shoulder;
    let fore = arm.wrist - arm.elbow;
    // An arm pointing at the camera is tracked too short. The sleeve then gathers on the arm
    // and its cuff does not slide past the hand.
    let elbow = upper.length();
    let tracked = ((elbow + fore.length()) / arm_length).min(1.0);
    let distance = p.along * cut.sleeve * arm_length * tracked;
    let (center, dir) = if distance <= elbow {
        (arm.shoulder + upper.normalized() * distance, upper)
    } else {
        (arm.elbow + fore.normalized() * (distance - elbow), fore)
    };
    let mut up = body.forward.cross(dir.normalized()) * sign;
    if up.length() < 0.2 {
        up = body.down * -1.0;
    }
    let up = up.normalized();
    let angle = p.armhole * std::f32::consts::PI;
    let reach = p.along * cut.sleeve;
    let radius = body.size * cut.sleeve_width * lerp(0.205, 0.125, (reach / 0.9).min(1.0));
    let tube = center + up * (angle.cos() * radius) + body.forward * (angle.sin() * radius * p.side);
    let t = (reach / 0.28).clamp(0.0, 1.0);
    let blend = t * t * (3.0 - 2.0 * t);
    (armhole + (center - arm.shoulder)).lerp(tube, blend)
}

struct Spring {
    a: usize,
    b: usize,
    kind: usize,
    rest: f32,
}

#[derive(Default)]
struct Cloth {
    params: Vec<f32>,
    render_map: Vec<u32>,
    triangles: Vec<u32>,
    spring_data: Vec<u32>,
    pose: Vec<f32>,
    settings: Vec<f32>,
    out_pos: Vec<f32>,
    out_normals: Vec<f32>,
    out_crinkle: Vec<f32>,

    particles: Vec<Particle>,
    springs: Vec<Spring>,
    pos: Vec<Vec3>,
    old: Vec<Vec3>,
    vel: Vec<Vec3>,
    rest: Vec<Vec3>,
    normals: Vec<Vec3>,
    area: Vec<f32>,
    inv_mass: Vec<f32>,
    /// Skinned position of every particle at the start and end of the frame.
    placed_before: Vec<Vec3>,
    placed: Vec<Vec3>,
    /// Allowed distance from that position, in shoulder widths.
    reach: Vec<f32>,
    fitted: Option<(Cut, f32, f32, f32)>,
    body: Option<Body>,
}

impl Cloth {
    fn new(particles: usize, vertices: usize, triangles: usize, springs: usize) -> Self {
        Self {
            params: vec![0.0; particles * PARAMS],
            render_map: vec![0; vertices],
            triangles: vec![0; triangles * 3],
            spring_data: vec![0; springs * 3],
            pose: vec![0.0; POSE_VALUES],
            settings: vec![0.0; SETTINGS],
            out_pos: vec![0.0; vertices * 3],
            out_normals: vec![0.0; vertices * 3],
            out_crinkle: vec![0.0; vertices],
            pos: vec![Vec3::default(); particles],
            old: vec![Vec3::default(); particles],
            vel: vec![Vec3::default(); particles],
            rest: vec![Vec3::default(); particles],
            normals: vec![Vec3::default(); particles],
            area: vec![0.0; particles],
            inv_mass: vec![0.0; particles],
            ..Self::default()
        }
    }

    /// Reads the mesh once its shared buffers are filled.
    fn start(&mut self) -> bool {
        let count = self.pos.len();
        if self.render_map.iter().any(|&i| i as usize >= count)
            || self.triangles.iter().any(|&i| i as usize >= self.render_map.len())
        {
            return false;
        }
        // Triangles arrive as render vertices. The solver works on sewn particles.
        for i in &mut self.triangles {
            *i = self.render_map[*i as usize];
        }
        self.particles = self
            .params
            .chunks_exact(PARAMS)
            .map(|v| Particle {
                part: v[0] as u32,
                side: v[1],
                across: v[2],
                armhole: v[3],
                height: v[4],
                width: v[5],
                along: v[6],
                flags: v[7] as u32,
            })
            .collect();
        self.springs = self
            .spring_data
            .chunks_exact(3)
            .map(|s| Spring { a: s[0] as usize, b: s[1] as usize, kind: s[2] as usize, rest: 0.0 })
            .collect();
        self.reach = self.particles.iter().map(Particle::reach).collect();
        self.springs.iter().all(|s| s.a < count && s.b < count && s.kind < 4)
    }

    fn place(&self, body: &Body, cut: &Cut, arm_length: f32) -> Vec<Vec3> {
        self.particles
            .iter()
            .map(|p| {
                if p.part == 0 {
                    place_torso(p, body, cut)
                } else {
                    place_sleeve(p, body, cut, arm_length)
                }
            })
            .collect()
    }

    /// Cuts the garment to size: rest lengths and mass come from its pattern pose.
    fn fit(&mut self, s: &Settings) {
        let now = (s.cut, s.size, s.height, s.arm);
        if let Some((cut, size, height, arm)) = self.fitted {
            let close = |a: f32, b: f32| (a - b).abs() < 0.004 * b.abs();
            if cut == s.cut && close(size, s.size) && close(height, s.height) && close(arm, s.arm) {
                return;
            }
        }
        self.fitted = Some(now);
        self.rest = self.place(&Body::pattern(s.size, s.height, s.arm), &s.cut, s.arm);
        for spring in &mut self.springs {
            let (a, b) = (spring.a, spring.b);
            spring.rest = (self.rest[b] - self.rest[a]).length();
            // The pattern pose bunches cloth under the arm. A real sleeve is cut only a little
            // shorter there than along the top.
            let (pa, pb) = (&self.particles[a], &self.particles[b]);
            if pa.part > 0 || pb.part > 0 {
                let along = |p: &Particle| if p.part > 0 { p.along } else { 0.0 };
                let cut_length = (along(pa) - along(pb)).abs() * s.cut.sleeve * s.arm;
                spring.rest = spring.rest.max(cut_length * 0.78);
            }
            // Knitted ribs pull the hem and cuffs inward.
            let ribbed = |i: usize| self.particles[i].flags & RIBBED != 0;
            if spring.kind == 1 && ribbed(a) && ribbed(b) {
                spring.rest *= 0.84;
            }
        }
        self.area.fill(0.0);
        for t in self.triangles.chunks_exact(3) {
            let [a, b, c] = [t[0] as usize, t[1] as usize, t[2] as usize];
            let area = (self.rest[b] - self.rest[a]).cross(self.rest[c] - self.rest[a]).length() / 6.0;
            for i in [a, b, c] {
                self.area[i] += area;
            }
        }
        let meters = SHOULDER_METERS / s.size;
        for (area, w) in self.area.iter_mut().zip(&mut self.inv_mass) {
            *area *= meters * meters;
            *w = 1.0 / (*area * s.density).max(1e-6);
        }
    }

    fn integrate(&mut self, s: &Settings, dt: f32) {
        let scale = s.size / SHOULDER_METERS;
        let damping = (-0.9 * dt).exp();
        for i in 0..self.pos.len() {
            let p = self.pos[i];
            let meters = p * (1.0 / scale);
            let gust = 0.6
                + 0.5 * (s.time * 1.3 + meters.0 * 2.1).sin()
                + 0.35 * (s.time * 3.1 + meters.1 * 4.3 + meters.0).sin();
            let air = Vec3(0.55, 0.05, 0.85) * (s.wind * 7.0 * gust);
            let mut v = self.vel[i] * (1.0 / scale) + Vec3(0.0, -9.81 * dt, 0.0);
            // Air pushes on the cloth surface, so light fabrics float and billow more.
            let n = self.normals[i];
            let relative = (air - v).dot(n);
            let gain = 0.72 * self.area[i] * self.inv_mass[i] * relative.abs() * dt;
            v = v + n * (relative * gain / (1.0 + gain));
            let speed = v.length();
            if speed > 9.0 {
                v = v * (9.0 / speed);
            }
            self.old[i] = p;
            self.pos[i] = p + v * (damping * dt * scale);
        }
    }

    fn solve_springs(&mut self, s: &Settings, dt: f32) {
        // XPBD compliance keeps the stiffness independent of the frame rate.
        let compliance = s.stiffness.map(|k| 1.0 / (k * dt * dt));
        for spring in &self.springs {
            let (a, b) = (self.pos[spring.a], self.pos[spring.b]);
            let delta = b - a;
            let length = delta.length();
            if length < 1e-7 {
                continue;
            }
            let (wa, wb) = (self.inv_mass[spring.a], self.inv_mass[spring.b]);
            let push = (length - spring.rest) / (length * (wa + wb + compliance[spring.kind]));
            self.pos[spring.a] = a + delta * (push * wa);
            self.pos[spring.b] = b - delta * (push * wb);
        }
    }

    /// Cloth resists stretching strongly once it is pulled past `MAX_STRETCH`.
    fn limit_stretch(&mut self, passes: usize) {
        for _ in 0..passes {
            for spring in self.springs.iter().filter(|spring| spring.kind < 2) {
                let (a, b) = (self.pos[spring.a], self.pos[spring.b]);
                let delta = b - a;
                let length = delta.length();
                let longest = spring.rest * MAX_STRETCH;
                if length > longest {
                    let (wa, wb) = (self.inv_mass[spring.a], self.inv_mass[spring.b]);
                    let push = (length - longest) / (length * (wa + wb));
                    self.pos[spring.a] = a + delta * (push * wa);
                    self.pos[spring.b] = b - delta * (push * wb);
                }
            }
        }
    }

    fn attach(&mut self, body: &Body, s: &Settings, dt: f32) {
        // Only the shoulder seam and back collar are held, softly. Everything else hangs.
        let compliance = 1.0 / (60.0 * dt * dt);
        for (i, p) in self.particles.iter().enumerate() {
            if p.flags & ATTACHED != 0 {
                let target = place_torso(p, body, &s.cut);
                let w = self.inv_mass[i];
                self.pos[i] = self.pos[i].lerp(target, w / (w + compliance));
            }
        }
    }

    fn collide(&mut self, body: &Body, before: &Body, s: &Settings) {
        let margin = s.size * 0.018;
        let radii = [SHOULDER_RADIUS, ELBOW_RADIUS, WRIST_RADIUS].map(|r| r * s.size + margin);
        for i in 0..self.pos.len() {
            let part = self.particles[i].part as usize;
            let touch = |contact: Option<Contact>, pos: &mut Vec3| {
                let Some(c) = contact else { return };
                *pos = *pos + c.normal * c.depth;
                // Coulomb friction, measured against the moving skin.
                let slide = *pos - self.old[i] - c.motion;
                let slide = slide - c.normal * slide.dot(c.normal);
                let length = slide.length();
                if length > 1e-9 {
                    *pos = *pos - slide * (s.friction * c.depth / length).min(1.0);
                }
            };
            let mut p = self.pos[i];
            if part == 0 {
                touch(torso_contact(p, body, before, margin), &mut p);
                // Rounded shoulders support the garment beside the neck.
                for (now, old) in body.arms.iter().zip(&before.arms) {
                    let tip = |arm: &Arm| arm.shoulder.lerp(arm.elbow, 0.15);
                    touch(
                        limb_contact(p, [now.shoulder, tip(now)], [old.shoulder, tip(old)], [radii[0]; 2]),
                        &mut p,
                    );
                }
            } else {
                let (now, old) = (&body.arms[part - 1], &before.arms[part - 1]);
                touch(
                    limb_contact(p, [now.shoulder, now.elbow], [old.shoulder, old.elbow], [radii[0], radii[1]]),
                    &mut p,
                );
                touch(
                    limb_contact(p, [now.elbow, now.wrist], [old.elbow, old.wrist], [radii[1], radii[2]]),
                    &mut p,
                );
            }
            if part > 0 {
                p = self.tuck_underarm(p, i, body, s);
            }
            self.pos[i] = p;
        }
    }

    /// Spare sleeve cloth next to the armhole stays inside the torso panels instead of
    /// poking through them. Farther down, the sleeve may pass in front of the chest.
    fn tuck_underarm(&self, p: Vec3, i: usize, body: &Body, s: &Settings) -> Vec3 {
        let along = self.particles[i].along;
        if along > 0.4 {
            return p;
        }
        let local = body.local(p);
        let half = 0.55 * s.size * s.cut.width;
        let inside = 1.0 - (local.0 / half).powi(2);
        if inside <= 0.0 || local.1 < 0.0 {
            return p;
        }
        let panel = 0.36 * s.size * s.cut.depth * inside.sqrt();
        let allowed = panel * 0.8 + s.size * (along - 0.12).max(0.0);
        let excess = local.2.abs() - allowed;
        if excess > 0.0 {
            p - body.forward * (excess * local.2.signum())
        } else {
            p
        }
    }

    fn advance(&mut self, s: &Settings, from: &Body, to: &Body) {
        // Fast movement gets more steps, so thin limbs do not jump through the cloth.
        let moved = from.arms.iter().zip(&to.arms).fold(0.0_f32, |far, (a, b)| {
            far.max((b.shoulder - a.shoulder).length())
                .max((b.elbow - a.elbow).length())
                .max((b.wrist - a.wrist).length())
        });
        let steps = ((moved / (s.size * 0.025)).ceil() as usize).clamp(SUBSTEPS, MAX_SUBSTEPS);
        let dt = s.dt / steps as f32;
        let mut before = *from;
        for step in 1..=steps {
            let body = from.lerp(to, step as f32 / steps as f32);
            self.integrate(s, dt);
            self.solve_springs(s, dt);
            self.attach(&body, s, dt);
            self.limit(step as f32 / steps as f32, s.size, body.down);
            self.limit_stretch(if step == steps { 8 } else { 2 });
            self.collide(&body, &before, s);
            if step == steps {
                self.limit_stretch(4);
            }
            for i in 0..self.pos.len() {
                self.vel[i] = (self.pos[i] - self.old[i]) * (1.0 / dt);
            }
            before = body;
        }
        self.update_normals();
    }

    /// Keeps cloth within a set distance of its place on the body. The distance is small at
    /// the shoulders and grows toward the cuffs and hem, where the cloth moves freely.
    fn limit(&mut self, t: f32, size: f32, down: Vec3) {
        for i in 0..self.pos.len() {
            let place = self.placed_before[i].lerp(self.placed[i], t);
            let mut offset = self.pos[i] - place;
            // A hem swings outward but hardly rises. Without this, a sudden movement can fold
            // it upward, and the folded cloth would stay that way.
            let p = &self.particles[i];
            if p.part == 0 {
                let below = ((p.height - PIT) / 0.45).clamp(0.0, 1.4);
                let rise = -offset.dot(down) - size * (0.03 + 0.05 * below * below);
                if rise > 0.0 {
                    offset = offset + down * rise;
                    self.pos[i] = place + offset;
                }
            }
            let far = offset.length();
            let reach = self.reach[i] * size;
            if far > reach {
                self.pos[i] = place + offset * (reach / far);
            }
        }
    }

    fn update_normals(&mut self) {
        self.normals.fill(Vec3::default());
        for t in self.triangles.chunks_exact(3) {
            let [a, b, c] = [t[0] as usize, t[1] as usize, t[2] as usize];
            let n = (self.pos[b] - self.pos[a]).cross(self.pos[c] - self.pos[a]);
            for i in [a, b, c] {
                self.normals[i] = self.normals[i] + n;
            }
        }
        for n in &mut self.normals {
            *n = n.normalized();
        }
    }

    fn step(&mut self, snap: bool) -> bool {
        let s = Settings::read(&self.settings);
        let body = Body::read(&self.pose, s.size, s.height);
        if self.particles.is_empty() || !(s.size > 0.0 && s.height > 0.0 && s.dt > 0.0) {
            return false;
        }
        self.fit(&s);
        self.placed_before = std::mem::take(&mut self.placed);
        self.placed = self.place(&body, &s.cut, s.arm);
        let jumped = self
            .body
            .is_some_and(|old| (old.center - body.center).length() > s.size * 0.8);
        if snap || jumped || self.body.is_none() {
            self.pos.clone_from(&self.placed);
            self.placed_before.clone_from(&self.placed);
            self.vel.fill(Vec3::default());
            self.update_normals();
            // Let the cloth fall into place before it is first shown.
            let settle = Settings { dt: 1.0 / 60.0, ..Settings::read(&self.settings) };
            for _ in 0..30 {
                self.advance(&settle, &body, &body);
            }
        } else if let Some(old) = self.body {
            self.advance(&s, &old, &body);
        }
        if self.pos.iter().any(|p| !p.length().is_finite()) {
            self.body = None;
            return false;
        }
        self.body = Some(body);
        self.write_output(&s);
        true
    }

    fn write_output(&mut self, s: &Settings) {
        // Compressed cloth is where fine wrinkles gather.
        let mut crinkle = vec![0.0_f32; self.pos.len()];
        for spring in self.springs.iter().filter(|spring| spring.kind < 2) {
            let length = (self.pos[spring.b] - self.pos[spring.a]).length();
            let bend = 1.0 - self.normals[spring.a].dot(self.normals[spring.b]).clamp(-1.0, 1.0);
            let squeeze = (1.0 - length / spring.rest.max(1e-6)).clamp(0.0, 0.5);
            let value = ((squeeze * 1.5 + bend * 1.2) * s.crinkle).min(1.0);
            crinkle[spring.a] = crinkle[spring.a].max(value);
            crinkle[spring.b] = crinkle[spring.b].max(value);
        }
        for (v, &i) in self.render_map.iter().enumerate() {
            let i = i as usize;
            self.pos[i].write(&mut self.out_pos, v);
            self.normals[i].write(&mut self.out_normals, v);
            self.out_crinkle[v] = crinkle[i];
        }
    }
}

thread_local! {
    static CLOTH: RefCell<Cloth> = RefCell::new(Cloth::default());
}

/// Allocates the shared buffers for a garment mesh.
#[no_mangle]
pub extern "C" fn cloth_load(particles: usize, vertices: usize, triangles: usize, springs: usize) -> bool {
    if !(1..=20_000).contains(&particles) || vertices > 40_000 || triangles > 80_000 || springs > 200_000 {
        return false;
    }
    CLOTH.with(|cloth| *cloth.borrow_mut() = Cloth::new(particles, vertices, triangles, springs));
    true
}

/// Returns a shared buffer address. Integer and float buffers all hold four-byte values.
#[no_mangle]
pub extern "C" fn cloth_ptr(id: u32) -> usize {
    CLOTH.with(|cloth| {
        let mut c = cloth.borrow_mut();
        match id {
            0 => c.params.as_mut_ptr() as usize,
            1 => c.render_map.as_mut_ptr() as usize,
            2 => c.triangles.as_mut_ptr() as usize,
            3 => c.spring_data.as_mut_ptr() as usize,
            4 => c.pose.as_mut_ptr() as usize,
            5 => c.settings.as_mut_ptr() as usize,
            6 => c.out_pos.as_mut_ptr() as usize,
            7 => c.out_normals.as_mut_ptr() as usize,
            8 => c.out_crinkle.as_mut_ptr() as usize,
            _ => 0,
        }
    })
}

/// Prepares the garment after its mesh buffers are filled.
#[no_mangle]
pub extern "C" fn cloth_start() -> bool {
    CLOTH.with(|cloth| cloth.borrow_mut().start())
}

/// Advances one frame. `snap` dresses the body again from the pattern.
#[no_mangle]
pub extern "C" fn cloth_step(snap: bool) -> bool {
    CLOTH.with(|cloth| cloth.borrow_mut().step(snap))
}

/// Returns how far threads are stretched past the cut size, for one share of all threads.
/// `cloth_stretch(0.99)` gives the ratio that 99% of threads stay below. Used by the tests.
#[no_mangle]
pub extern "C" fn cloth_stretch(share: f32) -> f32 {
    CLOTH.with(|cloth| {
        let cloth = cloth.borrow();
        let mut ratios: Vec<f32> = cloth
            .springs
            .iter()
            .filter(|spring| spring.kind < 2 && spring.rest > 1e-6)
            .map(|spring| (cloth.pos[spring.b] - cloth.pos[spring.a]).length() / spring.rest)
            .collect();
        if ratios.is_empty() {
            return 0.0;
        }
        ratios.sort_by(f32::total_cmp);
        ratios[((ratios.len() - 1) as f32 * share.clamp(0.0, 1.0)) as usize]
    })
}

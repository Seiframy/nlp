use super::Vec3;
use std::{
    cell::RefCell,
    f32::consts::{PI, TAU},
};

const VIEWS: usize = 4;
const META_LEN: usize = 16;
const POINTS: usize = 33;

struct View {
    pixels: Vec<u8>,
    meta: [f32; META_LEN],
}

impl View {
    fn new(size: usize) -> Self {
        Self {
            pixels: vec![0; size],
            meta: [0.0; META_LEN],
        }
    }

    fn center(&self) -> Vec3 {
        Vec3::read(&self.meta, 0)
    }
    fn right(&self) -> Vec3 {
        Vec3::read(&self.meta, 1)
    }
    fn down(&self) -> Vec3 {
        Vec3::read(&self.meta, 2)
    }
    fn forward(&self) -> Vec3 {
        Vec3::read(&self.meta, 3)
    }
    fn shoulder(&self) -> f32 {
        self.meta[12]
    }
    fn torso(&self) -> f32 {
        self.meta[13]
    }
    fn aspect(&self) -> f32 {
        self.meta[14]
    }
    fn has_photo(&self) -> bool {
        self.meta[15] > 0.5
    }

    fn sample(&self, x: f32, y: f32, width: usize, height: usize) -> Option<Vec3> {
        if !self.has_photo()
            || !x.is_finite()
            || !y.is_finite()
            || !(0.0..=1.0).contains(&x)
            || !(0.0..=1.0).contains(&y)
        {
            return None;
        }
        let px = (x * (width - 1) as f32).round() as usize;
        let py = (y * (height - 1) as f32).round() as usize;
        let i = (py * width + px) * 4;
        if self.pixels[i + 3] < 150 {
            return None;
        }
        let linear = |v: u8| {
            let n = f32::from(v) / 255.0;
            if n <= 0.04045 {
                n / 12.92
            } else {
                ((n + 0.055) / 1.055).powf(2.4)
            }
        };
        Some(Vec3(
            linear(self.pixels[i]),
            linear(self.pixels[i + 1]),
            linear(self.pixels[i + 2]),
        ))
    }

    // Measure the connected foreground span around the center of a silhouette row.
    fn span(&self, center: Vec3, width: usize, height: usize) -> Option<f32> {
        if !self.has_photo() {
            return None;
        }
        let u = 0.5 + center.0 / (2.0 * self.aspect());
        let v = 0.5 - center.1 * 0.5;
        if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
            return None;
        }
        let x = (u * (width - 1) as f32).round() as usize;
        let y = (v * (height - 1) as f32).round() as usize;
        let mask = |p: usize| self.pixels[(y * width + p) * 4 + 3] >= 150;
        if !mask(x) {
            return None;
        }
        let mut left = x;
        let mut right = x;
        while left > 0 && mask(left - 1) {
            left -= 1;
        }
        while right + 1 < width && mask(right + 1) {
            right += 1;
        }
        Some((right - left + 1) as f32 / width as f32 * self.aspect() * 2.0)
    }
}

#[derive(Default)]
struct Mesh {
    positions: Vec<f32>,
    normals: Vec<f32>,
    colors: Vec<f32>,
    indices: Vec<u32>,
}

struct Ellipsoid {
    center: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    radii: Vec3,
    color: Vec3,
    detail: usize,
}

impl Mesh {
    fn add(&mut self, shape: &Ellipsoid) {
        let base = (self.positions.len() / 3) as u32;
        let cols = shape.detail;
        let rows = cols / 2;
        let transform = |p: Vec3| shape.right * p.0 + shape.up * p.1 + shape.forward * p.2;
        for r in 0..=rows {
            let theta = PI * r as f32 / rows as f32;
            for c in 0..=cols {
                let phi = TAU * c as f32 / cols as f32;
                let unit = Vec3(
                    theta.sin() * phi.cos(),
                    theta.cos(),
                    theta.sin() * phi.sin(),
                );
                let p = transform(Vec3(
                    unit.0 * shape.radii.0,
                    unit.1 * shape.radii.1,
                    unit.2 * shape.radii.2,
                )) + shape.center;
                let n = transform(Vec3(
                    unit.0 / shape.radii.0,
                    unit.1 / shape.radii.1,
                    unit.2 / shape.radii.2,
                ))
                .normalized();
                self.positions.extend([p.0, p.1, p.2]);
                self.normals.extend([n.0, n.1, n.2]);
                self.colors
                    .extend([shape.color.0, shape.color.1, shape.color.2]);
            }
        }
        for r in 0..rows {
            for c in 0..cols {
                let a = base + (r * (cols + 1) + c) as u32;
                let b = a + 1;
                let d = a + (cols + 1) as u32;
                self.indices.extend([a, b, d, b, d + 1, d]);
            }
        }
    }

    fn limb(&mut self, start: Vec3, end: Vec3, radius: f32, color: Vec3) {
        let delta = start - end;
        let length = delta.length();
        if length < 0.01 {
            return;
        }
        let up = delta.normalized();
        let axis = if up.2.abs() < 0.9 {
            Vec3(0.0, 0.0, 1.0)
        } else {
            Vec3(1.0, 0.0, 0.0)
        };
        let right = up.cross(axis).normalized();
        let forward = right.cross(up).normalized();
        self.add(&Ellipsoid {
            center: (start + end) * 0.5,
            right,
            up,
            forward,
            radii: Vec3(radius, length * 0.5 + radius * 0.65, radius),
            color,
            detail: 24,
        });
    }
}

struct Scan {
    width: usize,
    height: usize,
    views: [View; VIEWS],
    points: [f32; POINTS * 4],
    garment_depth: f32,
    mesh: Mesh,
}

impl Scan {
    fn new(width: usize, height: usize) -> Self {
        Self {
            width,
            height,
            views: std::array::from_fn(|_| View::new(width * height * 4)),
            points: [0.0; POINTS * 4],
            garment_depth: 0.0,
            mesh: Mesh::default(),
        }
    }

    fn point(&self, i: usize) -> Option<Vec3> {
        let offset = i * 4;
        let p = Vec3(
            self.points[offset],
            self.points[offset + 1],
            self.points[offset + 2],
        );
        if self.points[offset + 3] >= 0.55 && p.0.is_finite() && p.1.is_finite() && p.2.is_finite()
        {
            Some(p)
        } else {
            None
        }
    }

    fn build(&mut self) -> bool {
        let front = &self.views[0];
        let shoulder = front.shoulder();
        let torso = front.torso();
        if !shoulder.is_finite()
            || shoulder < 0.05
            || !torso.is_finite()
            || torso < 0.05
            || self
                .views
                .iter()
                .any(|view| view.aspect() <= 0.0 || view.torso() <= 0.0)
        {
            return false;
        }
        let center = front.center();
        let up = front.down() * -1.0;
        let right = front.right();
        let forward = front.forward();
        let skin = Vec3(0.53, 0.32, 0.22);
        let pants = Vec3(0.07, 0.10, 0.15);
        let body_center = center + front.down() * (torso * 0.46);
        let width = front
            .span(body_center, self.width, self.height)
            .unwrap_or(shoulder * 0.85)
            .clamp(shoulder * 0.62, shoulder * 0.96);
        let mut side_depth = 0.0;
        let mut side_count = 0.0;
        for view in [&self.views[1], &self.views[3]] {
            let mid = view.center() + view.down() * (view.torso() * 0.42);
            if let Some(span) = view.span(mid, self.width, self.height) {
                side_depth += span * torso / view.torso();
                side_count += 1.0;
            }
        }
        let depth = if side_count > 0.0 {
            side_depth / side_count * 0.5
        } else {
            shoulder * 0.16
        };
        let depth = depth
            .clamp(shoulder * 0.10, shoulder * 0.27)
            .min(self.garment_depth.max(shoulder * 0.10));
        let mut mesh = Mesh::default();
        mesh.add(&Ellipsoid {
            center: body_center,
            right,
            up,
            forward,
            radii: Vec3(width * 0.47, torso * 0.58, depth),
            color: skin,
            detail: 40,
        });

        let nose = self.point(0).unwrap_or(center + up * (shoulder * 0.42));
        // Align the face to the captured nose; ears improve its width estimate when available.
        let head_height = (nose - center)
            .dot(up)
            .abs()
            .clamp(shoulder * 0.24, shoulder * 0.70);
        let head_center = Vec3(
            nose.0,
            nose.1 + head_height * 0.06,
            center.2 + forward.2 * shoulder * 0.025,
        );
        let ear_width = match (self.point(7), self.point(8)) {
            (Some(a), Some(b)) if (a - b).length() > shoulder * 0.15 => (a - b).length() * 0.55,
            _ => shoulder * 0.20,
        };
        let head_width = ear_width.clamp(shoulder * 0.15, shoulder * 0.29);
        let head_radius = (head_height * 0.62).clamp(shoulder * 0.21, shoulder * 0.34);
        let head_depth = shoulder * 0.20;
        mesh.limb(
            center + up * (shoulder * 0.03),
            head_center - up * (head_radius * 0.66),
            shoulder * 0.105,
            skin,
        );
        mesh.add(&Ellipsoid {
            center: head_center,
            right,
            up,
            forward,
            radii: Vec3(head_width, head_radius, head_depth),
            color: skin,
            detail: 64,
        });

        for (a, b, radius) in [
            (11, 13, 0.085),
            (13, 15, 0.065),
            (12, 14, 0.085),
            (14, 16, 0.065),
        ] {
            if let (Some(start), Some(end)) = (self.point(a), self.point(b)) {
                mesh.limb(start, end, shoulder * radius, skin);
            }
        }
        for i in [15, 16] {
            if let Some(wrist) = self.point(i) {
                let center = wrist + front.down() * (shoulder * 0.065);
                mesh.add(&Ellipsoid {
                    center,
                    right,
                    up,
                    forward,
                    radii: Vec3(shoulder * 0.072, shoulder * 0.10, shoulder * 0.05),
                    color: skin,
                    detail: 20,
                });
            }
        }
        for (a, b, radius) in [
            (23, 25, 0.115),
            (24, 26, 0.115),
            (25, 27, 0.085),
            (26, 28, 0.085),
        ] {
            if let (Some(start), Some(end)) = (self.point(a), self.point(b)) {
                mesh.limb(start, end, shoulder * radius, pants);
            }
        }
        for i in [27, 28] {
            if let Some(ankle) = self.point(i) {
                mesh.add(&Ellipsoid {
                    center: ankle + forward * (shoulder * 0.09),
                    right,
                    up,
                    forward,
                    radii: Vec3(shoulder * 0.10, shoulder * 0.07, shoulder * 0.19),
                    color: pants,
                    detail: 24,
                });
            }
        }

        // Texture the mesh by projecting each surface point into the four registered photos.
        for i in 0..mesh.positions.len() / 3 {
            let p = Vec3::read(&mesh.positions, i) - center;
            let n = Vec3::read(&mesh.normals, i);
            let local = Vec3(p.dot(right), p.dot(front.down()), p.dot(forward));
            let local_n = Vec3(n.dot(right), n.dot(front.down()), n.dot(forward));
            let mut color = Vec3::default();
            let mut total = 0.0;
            for view in &self.views {
                let transformed_n =
                    view.right() * local_n.0 + view.down() * local_n.1 + view.forward() * local_n.2;
                let weight = transformed_n.2.max(0.0).powi(4);
                if weight < 0.002 {
                    continue;
                }
                let scale = view.torso() / torso;
                let projected = view.center()
                    + (view.right() * local.0 + view.down() * local.1 + view.forward() * local.2)
                        * scale;
                let x = 0.5 + projected.0 / (view.aspect() * 2.0);
                let y = 0.5 - projected.1 * 0.5;
                if let Some(sample) = view.sample(x, y, self.width, self.height) {
                    color = color + sample * weight;
                    total += weight;
                }
            }
            if total > 0.002 {
                let sampled = color * (1.0 / total);
                let base = Vec3::read(&mesh.colors, i);
                base.lerp(sampled, (total * 2.0).clamp(0.0, 1.0))
                    .write(&mut mesh.colors, i);
            }
        }
        self.mesh = mesh;
        true
    }
}

thread_local! { static SCAN: RefCell<Option<Scan>> = const { RefCell::new(None) }; }

#[no_mangle]
pub extern "C" fn avatar_configure(width: usize, height: usize) -> bool {
    if !(16..=1024).contains(&width) || !(16..=1024).contains(&height) {
        return false;
    }
    SCAN.with(|scan| *scan.borrow_mut() = Some(Scan::new(width, height)));
    true
}

#[no_mangle]
pub extern "C" fn avatar_pixels(view: usize) -> *mut u8 {
    SCAN.with(|scan| {
        scan.borrow_mut()
            .as_mut()
            .and_then(|s| s.views.get_mut(view))
            .map_or(std::ptr::null_mut(), |v| v.pixels.as_mut_ptr())
    })
}

#[no_mangle]
pub extern "C" fn avatar_meta(view: usize) -> *mut f32 {
    SCAN.with(|scan| {
        scan.borrow_mut()
            .as_mut()
            .and_then(|s| s.views.get_mut(view))
            .map_or(std::ptr::null_mut(), |v| v.meta.as_mut_ptr())
    })
}

#[no_mangle]
pub extern "C" fn avatar_points() -> *mut f32 {
    SCAN.with(|scan| {
        scan.borrow_mut()
            .as_mut()
            .map_or(std::ptr::null_mut(), |s| s.points.as_mut_ptr())
    })
}

#[no_mangle]
pub extern "C" fn avatar_generate(garment_depth: f32) -> bool {
    SCAN.with(|scan| {
        let mut scan = scan.borrow_mut();
        let Some(scan) = scan.as_mut() else {
            return false;
        };
        scan.garment_depth = garment_depth;
        scan.build()
    })
}

#[no_mangle]
pub extern "C" fn avatar_mesh_len(buffer: u32) -> usize {
    SCAN.with(|scan| {
        scan.borrow().as_ref().map_or(0, |s| match buffer {
            0 => s.mesh.positions.len(),
            1 => s.mesh.normals.len(),
            2 => s.mesh.colors.len(),
            3 => s.mesh.indices.len(),
            _ => 0,
        })
    })
}

#[no_mangle]
pub extern "C" fn avatar_mesh_ptr(buffer: u32) -> usize {
    SCAN.with(|scan| {
        scan.borrow().as_ref().map_or(0, |s| match buffer {
            0 => s.mesh.positions.as_ptr() as usize,
            1 => s.mesh.normals.as_ptr() as usize,
            2 => s.mesh.colors.as_ptr() as usize,
            3 => s.mesh.indices.as_ptr() as usize,
            _ => 0,
        })
    })
}

#[no_mangle]
pub extern "C" fn avatar_clear() {
    SCAN.with(|scan| *scan.borrow_mut() = None);
}

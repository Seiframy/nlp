use std::cell::RefCell;
use std::ops::{Add, Mul, Sub};

mod avatar;
mod pose;

#[derive(Clone, Copy, Default)]
struct Vec3(f32, f32, f32);

impl Vec3 {
    fn read(values: &[f32], index: usize) -> Self {
        let i = index * 3;
        Self(values[i], values[i + 1], values[i + 2])
    }

    fn write(self, values: &mut [f32], index: usize) {
        let i = index * 3;
        values[i..i + 3].copy_from_slice(&[self.0, self.1, self.2]);
    }

    fn dot(self, other: Self) -> f32 {
        self.0 * other.0 + self.1 * other.1 + self.2 * other.2
    }

    fn cross(self, other: Self) -> Self {
        Self(
            self.1 * other.2 - self.2 * other.1,
            self.2 * other.0 - self.0 * other.2,
            self.0 * other.1 - self.1 * other.0,
        )
    }

    fn length(self) -> f32 {
        self.dot(self).sqrt()
    }

    fn normalized(self) -> Self {
        let length = self.length();
        if length > 0.0 {
            self * (1.0 / length)
        } else {
            self
        }
    }

    fn lerp(self, other: Self, t: f32) -> Self {
        self + (other - self) * t
    }
}

impl Add for Vec3 {
    type Output = Self;

    fn add(self, other: Self) -> Self {
        Self(self.0 + other.0, self.1 + other.1, self.2 + other.2)
    }
}

impl Sub for Vec3 {
    type Output = Self;

    fn sub(self, other: Self) -> Self {
        Self(self.0 - other.0, self.1 - other.1, self.2 - other.2)
    }
}

impl Mul<f32> for Vec3 {
    type Output = Self;

    fn mul(self, scale: f32) -> Self {
        Self(self.0 * scale, self.1 * scale, self.2 * scale)
    }
}

struct Frame {
    dt: f32,
    time: f32,
    shoulder: f32,
    gravity: f32,
    wind: f32,
    damping: f32,
    stiffness: f32,
    bending: f32,
    crinkle_depth: f32,
    crinkle_scale: f32,
    center: Vec3,
    radii: Vec3,
    right: Vec3,
    down: Vec3,
    forward: Vec3,
}

impl Frame {
    fn read(values: &[f32]) -> Self {
        Self {
            dt: values[0],
            time: values[1],
            shoulder: values[2],
            gravity: values[3],
            wind: values[4],
            damping: values[5],
            stiffness: values[6],
            bending: values[7],
            crinkle_depth: values[8],
            crinkle_scale: values[9],
            center: Vec3(values[10], values[11], values[12]),
            radii: Vec3(values[13], values[14], values[15]),
            right: Vec3(values[16], values[17], values[18]),
            down: Vec3(values[19], values[20], values[21]),
            forward: Vec3(values[22], values[23], values[24]),
        }
    }
}

struct Springs {
    pairs: Vec<(usize, usize)>,
    rest: Vec<f32>,
}

impl Springs {
    fn new(pairs: Vec<(usize, usize)>) -> Self {
        let rest = vec![0.0; pairs.len()];
        Self { pairs, rest }
    }

    fn solve(&self, pos: &mut [f32], pin: &[f32], stiffness: f32, buckle: &Buckling) {
        for (&(i, j), &rest) in self.pairs.iter().zip(&self.rest) {
            if rest < 1e-5 {
                continue;
            }
            let a = Vec3::read(pos, i);
            let b = Vec3::read(pos, j);
            let delta = b - a;
            let dist = delta.length();
            if dist < 1e-6 {
                continue;
            }

            let wi = 1.0 - pin[i] * 0.78;
            let wj = 1.0 - pin[j] * 0.78;
            let correction = delta * ((dist - rest) / dist * stiffness / (wi + wj));
            let mut a = a + correction * wi;
            let mut b = b - correction * wj;
            if buckle.depth > 0.01 && dist < rest * 0.965 {
                let local = i % buckle.sheet_count;
                let r = (local / buckle.stride) as f32;
                let c = (local % buckle.stride) as f32;
                let phase = (c * 1.45 * buckle.scale + r * 1.15 * buckle.scale + buckle.time * 1.2)
                    .sin()
                    + 0.55 * (c * 2.35 * buckle.scale - r * 1.85 * buckle.scale).cos();
                let compression = ((rest * 0.965 - dist) / rest).clamp(0.0, 0.35);
                let sign = if i >= buckle.sheet_count { -1.0 } else { 1.0 };
                let amount = compression * rest * 0.24 * buckle.depth * phase * sign;
                a = a + buckle.forward * (amount * wi);
                b = b - buckle.forward * (amount * 0.5 * wj);
            }
            a.write(pos, i);
            b.write(pos, j);
        }
    }
}

struct Buckling {
    depth: f32,
    scale: f32,
    time: f32,
    sheet_count: usize,
    stride: usize,
    forward: Vec3,
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

struct Fit {
    shoulder: f32,
    grid_w: f32,
    grid_h: f32,
    depth: f32,
    torso_height: f32,
    length_scale: f32,
    hem_flare: f32,
    torso_length: f32,
    waist_pin: f32,
    sleeve_reach: f32,
    silhouette: u32,
}

impl Fit {
    fn read(values: &[f32]) -> Self {
        Self {
            shoulder: values[0],
            grid_w: values[1],
            grid_h: values[2],
            depth: values[3],
            torso_height: values[4],
            length_scale: values[5],
            hem_flare: values[6],
            torso_length: values[7],
            waist_pin: values[8],
            sleeve_reach: values[9],
            silhouette: values[10] as u32,
        }
    }
}

fn sleeve_point(arm: &[Vec3; 5], reach: f32) -> (Vec3, Vec3) {
    let (i, t) = if reach <= 0.54 {
        let t = reach / 0.54;
        if t <= 0.333 {
            (0, t / 0.333)
        } else if t <= 0.667 {
            (1, (t - 0.333) / 0.334)
        } else {
            (2, (t - 0.667) / 0.333)
        }
    } else {
        (3, (reach - 0.54) / 0.46)
    };
    (arm[i].lerp(arm[i + 1], t), arm[i + 1] - arm[i])
}

struct Cloth {
    cols: usize,
    rows: usize,
    sheet_count: usize,
    pos: Vec<f32>,
    prev: Vec<f32>,
    target: Vec<f32>,
    pin: Vec<f32>,
    normals: Vec<f32>,
    smooth_normals: Vec<f32>,
    crinkle: Vec<f32>,
    structural: Springs,
    shear: Springs,
    bending: Springs,
    width: Vec<f32>,
    triangles: Vec<[usize; 3]>,
    frame: [f32; 25],
    fit: [f32; 11],
    rig: [f32; 42],
}

impl Cloth {
    fn new(cols: usize, rows: usize) -> Self {
        let stride = cols + 1;
        let sheet_count = stride * (rows + 1);
        let count = sheet_count * 2;
        let mut structural = Vec::new();
        let mut shear = Vec::new();
        let mut bending = Vec::new();
        let mut triangles = Vec::new();
        for sheet in 0..2 {
            let base = sheet * sheet_count;
            for r in 0..=rows {
                for c in 0..=cols {
                    let i = base + r * stride + c;
                    if c < cols {
                        structural.push((i, i + 1));
                    }
                    if r < rows {
                        structural.push((i, i + stride));
                    }
                    if c < cols && r < rows {
                        shear.push((i, i + stride + 1));
                        shear.push((i + 1, i + stride));
                        let b = i + 1;
                        let d = i + stride;
                        let e = d + 1;
                        if sheet == 0 {
                            triangles.extend([[i, d, b], [b, d, e]]);
                        } else {
                            triangles.extend([[i, b, d], [b, e, d]]);
                        }
                    }
                    if c + 2 <= cols {
                        bending.push((i, i + 2));
                    }
                    if r + 2 <= rows {
                        bending.push((i, i + 2 * stride));
                    }
                }
            }
        }
        Self {
            cols,
            rows,
            sheet_count,
            pos: vec![0.0; count * 3],
            prev: vec![0.0; count * 3],
            target: vec![0.0; count * 3],
            pin: vec![0.0; count],
            normals: vec![0.0; count * 3],
            smooth_normals: vec![0.0; count * 3],
            crinkle: vec![0.0; count],
            structural: Springs::new(structural),
            shear: Springs::new(shear),
            bending: Springs::new(bending),
            width: vec![0.0; sheet_count],
            triangles,
            frame: [0.0; 25],
            fit: [0.0; 11],
            rig: [0.0; 42],
        }
    }

    fn prepare_targets(&mut self) {
        let fit = Fit::read(&self.fit);
        let stride = self.cols + 1;
        let sh_mid = Vec3::read(&self.rig, 0);
        let right = Vec3::read(&self.rig, 1);
        let down = Vec3::read(&self.rig, 2);
        let forward = Vec3::read(&self.rig, 3);
        let left = std::array::from_fn(|i| Vec3::read(&self.rig, i + 4));
        let right_arm = std::array::from_fn(|i| Vec3::read(&self.rig, i + 9));

        let mut rest_xy = Vec::with_capacity(self.sheet_count);
        for r in 0..=self.rows {
            let v = r as f32 / self.rows as f32;
            let flare_t = ((v - 0.56) / 0.44).clamp(0.0, 1.0);
            let flare = lerp(1.0, fit.hem_flare, flare_t);
            let length_boost = lerp(1.0, fit.torso_length, flare_t * 0.45);
            for c in 0..=self.cols {
                let u = c as f32 / self.cols as f32;
                rest_xy.push(Vec3(
                    (u - 0.5) * fit.grid_w * flare,
                    -v * fit.grid_h * length_boost,
                    0.0,
                ));

                let i = r * stride + c;
                let b = i + self.sheet_count;
                let torso_u = (u - 0.5) / 0.43;
                let v_norm = ((v - 0.175) / 0.60).clamp(-0.1, 1.75);
                let shoulder = lerp(fit.shoulder, fit.shoulder * 0.90, v_norm.clamp(0.0, 1.0));
                let spine = sh_mid + down * (v_norm * fit.torso_height * fit.length_scale);
                let mut center = spine + right * (torso_u * shoulder * flare);
                let pi = std::f32::consts::PI;
                let profile = (torso_u * pi * 0.9).clamp(-pi * 0.48, pi * 0.48).cos();
                let chest_depth = fit.depth * (0.34 + 0.72 * profile.max(0.0));
                let mut depth = chest_depth;
                let mut pin = 0.04;
                if (0.275..=0.725).contains(&u) {
                    pin = if v <= 0.16 {
                        0.86
                    } else if v <= 0.36 {
                        0.34
                    } else if v <= 0.60 {
                        (fit.waist_pin * 1.3).clamp(0.12, 0.38)
                    } else {
                        0.04
                    };
                } else {
                    let is_left = u < 0.5;
                    let wing = if is_left {
                        (0.285 - u) / 0.25
                    } else {
                        (u - 0.715) / 0.25
                    };
                    let wing = wing.clamp(0.0, 1.0);
                    let sleeve_max = if fit.silhouette == 1 { 0.37 } else { 0.43 };
                    if v <= sleeve_max && fit.silhouette != 2 {
                        let arm = if is_left { &left } else { &right_arm };
                        let reach = (wing * fit.sleeve_reach).clamp(0.0, 1.0);
                        let (point, segment) = sleeve_point(arm, reach);
                        let arm_dir = segment * (1.0 / segment.length().max(1e-4));
                        let perp = arm_dir.cross(forward);
                        let mut perp = perp * (1.0 / perp.length().max(1e-4));
                        let inward = right * if is_left { 1.0 } else { -1.0 };
                        let hint = down * 0.72 + inward * 0.68;
                        if perp.dot(hint) < 0.0 {
                            perp = perp * -1.0;
                        }
                        let sleeve = point + perp * ((v - 0.21) * fit.grid_h * 0.64);
                        let blend = (wing / 0.24).clamp(0.0, 1.0);
                        let blend = blend * blend * (3.0 - 2.0 * blend);
                        center = center.lerp(sleeve, blend);
                        depth = lerp(chest_depth, fit.depth * 0.36, blend);
                        pin = if v <= 0.26 {
                            lerp(0.62, 0.52, blend)
                        } else {
                            lerp(0.30, 0.22, blend)
                        };
                    }
                }
                self.width[i] = depth * 2.0;
                (center + forward * depth).write(&mut self.target, i);
                (center - forward * depth).write(&mut self.target, b);
                self.pin[i] = pin;
                self.pin[b] = pin;
            }
        }
        for springs in [&mut self.structural, &mut self.shear, &mut self.bending] {
            for (&(i, j), rest) in springs.pairs.iter().zip(&mut springs.rest) {
                let delta = rest_xy[j % self.sheet_count] - rest_xy[i % self.sheet_count];
                *rest = delta.length();
            }
        }
    }

    fn integrate(&mut self, frame: &Frame) {
        let dt_sq = (frame.dt * 0.5).powi(2);
        let stride = self.cols + 1;
        for i in 0..self.pin.len() {
            let p = Vec3::read(&self.pos, i);
            let velocity = (p - Vec3::read(&self.prev, i)) * frame.damping;
            p.write(&mut self.prev, i);
            let local = i % self.sheet_count;
            let r = (local / stride) as f32;
            let c = (local % stride) as f32;
            let wave = (frame.time * 2.7 + r * 0.35 + c * 0.24).sin() * 0.6
                + (frame.time * 4.3 - r * 0.25 + c * 0.42).cos() * 0.4;
            let sign = if i >= self.sheet_count { -1.0 } else { 1.0 };
            let fx = frame.wind * 0.16 * wave * frame.shoulder;
            let f = frame.wind * 0.24 * (0.25 + wave) * frame.shoulder * sign;
            let force = Vec3(
                fx + frame.forward.0 * f,
                -frame.gravity,
                frame.forward.2 * f,
            );
            let next = p + velocity + force * dt_sq;
            let target = Vec3::read(&self.target, i);
            next.lerp(target, self.pin[i] * 0.78)
                .write(&mut self.pos, i);
        }
    }

    fn solve_width(&mut self) {
        for (i, &rest) in self.width.iter().enumerate() {
            let j = i + self.sheet_count;
            let a = Vec3::read(&self.pos, i);
            let b = Vec3::read(&self.pos, j);
            let delta = b - a;
            let dist = delta.length();
            if rest < 1e-5 || dist < 1e-6 {
                continue;
            }
            let correction = delta * ((dist - rest) / dist * 0.5 * 0.42);
            (a + correction).write(&mut self.pos, i);
            (b - correction).write(&mut self.pos, j);
        }
    }

    fn collide(&mut self, frame: &Frame) {
        for i in 0..self.pin.len() {
            let mut p = Vec3::read(&self.pos, i);
            if self.pin[i] >= 0.8 {
                p = p.lerp(Vec3::read(&self.target, i), 0.88);
            }
            let offset = p - frame.center;
            let local = Vec3(
                offset.dot(frame.right) / frame.radii.0,
                offset.dot(frame.down) / frame.radii.1,
                offset.dot(frame.forward) / frame.radii.2,
            );
            let dist_sq = local.dot(local);
            if dist_sq > 1e-6 && dist_sq < 1.0 {
                let sign = if i >= self.sheet_count { -1.0 } else { 1.0 };
                let push = (1.0 - dist_sq.sqrt()) * 0.35;
                p = p + frame.forward * (sign * frame.radii.2 * push * 0.5);
            }
            p.write(&mut self.pos, i);
        }
    }

    fn update_normals(&mut self) {
        self.normals.fill(0.0);
        self.crinkle.fill(0.0);
        for &[a, b, c] in &self.triangles {
            let origin = Vec3::read(&self.pos, a);
            let ab = Vec3::read(&self.pos, b) - origin;
            let ac = Vec3::read(&self.pos, c) - origin;
            let normal = ab.cross(ac);
            for i in [a, b, c] {
                (Vec3::read(&self.normals, i) + normal).write(&mut self.normals, i);
            }
        }
        for i in 0..self.pin.len() {
            Vec3::read(&self.normals, i)
                .normalized()
                .write(&mut self.normals, i);
        }
        self.smooth_normals.copy_from_slice(&self.normals);
        let stride = self.cols + 1;
        for sheet in 0..2 {
            for r in 1..self.rows {
                for c in 1..self.cols {
                    let i = sheet * self.sheet_count + r * stride + c;
                    let mut normal = Vec3::read(&self.smooth_normals, i) * 2.0;
                    for j in [i - 1, i + 1, i - stride, i + stride] {
                        normal = normal + Vec3::read(&self.smooth_normals, j);
                    }
                    normal.normalized().write(&mut self.normals, i);
                }
            }
        }
        for (&(i, j), &rest) in self.structural.pairs.iter().zip(&self.structural.rest) {
            if rest < 1e-5 {
                continue;
            }
            let dist = (Vec3::read(&self.pos, j) - Vec3::read(&self.pos, i)).length();
            let strain = ((rest - dist) / rest).clamp(0.0, 0.4) * 2.4;
            let dot = Vec3::read(&self.normals, i).dot(Vec3::read(&self.normals, j));
            let bend = (1.0 - dot.clamp(-1.0, 1.0)) * 2.8;
            let value = (strain + bend).clamp(0.0, 1.0);
            self.crinkle[i] = self.crinkle[i].max(value);
            self.crinkle[j] = self.crinkle[j].max(value);
        }
    }

    fn step(&mut self) {
        let frame = Frame::read(&self.frame);
        let mut buckle = Buckling {
            depth: 0.0,
            scale: frame.crinkle_scale,
            time: frame.time,
            sheet_count: self.sheet_count,
            stride: self.cols + 1,
            forward: frame.forward,
        };
        for _ in 0..2 {
            self.integrate(&frame);
            for iter in 0..4 {
                buckle.depth = if iter == 0 { frame.crinkle_depth } else { 0.0 };
                self.structural
                    .solve(&mut self.pos, &self.pin, frame.stiffness, &buckle);
                buckle.depth = 0.0;
                self.shear
                    .solve(&mut self.pos, &self.pin, frame.stiffness * 0.85, &buckle);
                self.bending
                    .solve(&mut self.pos, &self.pin, frame.bending, &buckle);
                self.solve_width();
                self.collide(&frame);
            }
        }
        self.update_normals();
    }
}

thread_local! {
    static CLOTH: RefCell<Option<Cloth>> = const { RefCell::new(None) };
}

/// Prepares the shared WASM buffers for a grid with two panels.
#[no_mangle]
pub extern "C" fn configure(cols: usize, rows: usize) -> bool {
    if cols == 0 || rows == 0 || cols > 32767 || rows > 32767 || (cols + 1) * (rows + 1) > 32768 {
        return false;
    }
    CLOTH.with(|cloth| {
        let mut cloth = cloth.borrow_mut();
        if cloth
            .as_ref()
            .is_none_or(|c| c.cols != cols || c.rows != rows)
        {
            *cloth = Some(Cloth::new(cols, rows));
        }
    });
    true
}

/// Exposes a stable buffer address until the next grid resize.
#[no_mangle]
pub extern "C" fn buffer_ptr(id: u32) -> *mut f32 {
    CLOTH.with(|cloth| {
        let mut cloth = cloth.borrow_mut();
        let Some(cloth) = cloth.as_mut() else {
            return std::ptr::null_mut();
        };
        match id {
            0 => cloth.pos.as_mut_ptr(),
            1 => cloth.prev.as_mut_ptr(),
            2 => cloth.target.as_mut_ptr(),
            3 => cloth.pin.as_mut_ptr(),
            4 => cloth.structural.rest.as_mut_ptr(),
            5 => cloth.shear.rest.as_mut_ptr(),
            6 => cloth.bending.rest.as_mut_ptr(),
            7 => cloth.width.as_mut_ptr(),
            8 => cloth.frame.as_mut_ptr(),
            9 => cloth.normals.as_mut_ptr(),
            10 => cloth.crinkle.as_mut_ptr(),
            11 => cloth.fit.as_mut_ptr(),
            12 => cloth.rig.as_mut_ptr(),
            _ => std::ptr::null_mut(),
        }
    })
}

/// Generates pose-dependent garment targets and spring rest lengths.
#[no_mangle]
pub extern "C" fn prepare_targets() -> bool {
    CLOTH.with(|cloth| {
        let mut cloth = cloth.borrow_mut();
        let Some(cloth) = cloth.as_mut() else {
            return false;
        };
        cloth.prepare_targets();
        true
    })
}

/// Runs one simulation frame using the prepared buffers.
#[no_mangle]
pub extern "C" fn step() -> bool {
    CLOTH.with(|cloth| {
        let mut cloth = cloth.borrow_mut();
        let Some(cloth) = cloth.as_mut() else {
            return false;
        };
        cloth.step();
        true
    })
}

const GARMENT = [
  ['chest', 'Chest', -16, 30], ['waist', 'Waist and hem', -16, 30], ['length', 'Body length', -5, 12],
  ['sleeve', 'Sleeve length', -5, 6], ['sleeveWidth', 'Sleeve width', -3, 6],
];
const PERSON = [['bodyChest', 'Your chest', -10, 26], ['bodyWaist', 'Your waist', -10, 26]];
// Example steps between sizes, not a brand's chart.
const STEP = { chest: 8, waist: 8, length: 2.5, sleeve: 1.5, sleeveWidth: 1 };
const GRADES = { S: -1, M: 0, L: 1, XL: 2 };

const COLORS = { Oat: '#cfc4b0', Graphite: '#3a3c42', Navy: '#22304f', Forest: '#2f4d3c', Brick: '#93402f', Lilac: '#a094c0' };

const feel = (spare) => (spare < 0 ? 'too tight' : spare < 8 ? 'close' : spare < 24 ? 'regular' : 'loose');

/** Live measurements for a real 3D garment, in centimeters. */
export class SizePanel {
  constructor(box) {
    this.box = box;
    box.innerHTML = `
      <div class="panel-title"><strong>Hoodie size</strong><button class="text-btn" type="button">Reset sizes</button></div>
      <div class="size-grades" role="group" aria-label="Example sizes"></div>
      <div class="size-colors" role="group" aria-label="Color"></div>
      <div class="size-list"></div>
      <p class="size-fit" role="status"></p>
      <p class="size-credit">3D model: <a href="https://sketchfab.com/3d-models/underrated-hoodie-9b898f0b2be344cfa07ba6b3a83708b4" target="_blank" rel="noopener">UnderRated Hoodie</a> by <a href="https://sketchfab.com/underratedhoodie" target="_blank" rel="noopener">UnderRated</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, refitted, recut and recolored, prints removed.</p>`;
    this.rows = {};
  }

  _fields() {
    const { cut } = this.garment.m;
    const garment = GARMENT.filter(([name]) => cut.sleeves || !name.startsWith('sleeve'))
      .map((field) => (cut.skirt && field[0] === 'length' ? ['length', 'Dress length', -25, 15] : field));
    return [...garment, ...PERSON];
  }

  /** Shows the measurements of one garment. The person's own measurements carry over. */
  attach(garment, name) {
    if (this.garment === garment) return;
    const body = this.garment?.sizes;
    this.garment = garment;
    if (body) Object.assign(garment.sizes, { bodyChest: body.bodyChest, bodyWaist: body.bodyWaist });
    const { base } = garment;
    this.rows = {};
    for (const part of ['.size-list', '.size-grades', '.size-colors']) this.box.querySelector(part).replaceChildren();
    this.box.querySelector('strong').textContent = `${name} size`;
    this.box.querySelector('.size-credit').hidden = !['hoodie', 'varsity', 'blouse', 'vest'].includes(garment.kind);
    for (const [name, label, less, more] of this._fields()) {
      const row = document.createElement('label');
      row.className = 'slider-row';
      row.innerHTML = `<span class="slider-label"><span>${label}</span><output></output></span><input type="range" step="0.5">`;
      const input = row.querySelector('input');
      Object.assign(input, { min: base[name] + less, max: base[name] + more });
      input.addEventListener('input', () => this.set({ [name]: Number(input.value) }));
      this.rows[name] = [input, row.querySelector('output')];
      this.box.querySelector('.size-list').append(row);
    }
    for (const grade of Object.keys(GRADES)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icon-btn';
      button.textContent = grade;
      button.addEventListener('click', () => this.set(this._grade(grade)));
      this.box.querySelector('.size-grades').append(button);
    }
    for (const [name, color] of Object.entries(COLORS)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = name;
      button.setAttribute('aria-label', name);
      button.style.background = color;
      button.addEventListener('click', () => this.onColor?.(color));
      this.box.querySelector('.size-colors').append(button);
    }
    this.box.querySelector('.text-btn').onclick = () => this.set(base);
    this.set({});
  }

  _grade(grade) {
    return Object.fromEntries(Object.entries(STEP).filter(([key]) => key in this.garment.base).map(([key, step]) => [key, this.garment.base[key] + step * GRADES[grade]]));
  }

  set(changes) {
    const sizes = Object.assign(this.garment.sizes, changes);
    for (const [name, [input, output]] of Object.entries(this.rows)) {
      input.value = sizes[name];
      output.textContent = `${sizes[name]} cm`;
    }
    for (const button of this.box.querySelector('.size-grades').children) {
      const active = Object.entries(this._grade(button.textContent)).every(([key, value]) => sizes[key] === value);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    this.box.querySelector('.size-fit').textContent = [['Chest', sizes.chest - sizes.bodyChest], ['Waist', sizes.waist - sizes.bodyWaist]]
      .map(([name, spare]) => `${name}: ${feel(spare)} (${spare < 0 ? `${-spare} cm short` : `${spare} cm spare`})`).join('\n');
  }
}

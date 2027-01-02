// Adapted from https://raw.githubusercontent.com/pingdotgg/t3code/ae0d2db4206412af7a95732e507c4ca8da3ace41/apps/marketing/src/lib/logoPhysics.ts
import Matter from "matter-js";

const { Bodies, Body, Composite, Constraint, Engine, Events, Query } = Matter;

const EDGE_INSET = 10;

const MAX_SLIDE_STEPS = 180;
const MAX_PULL = 120;
const WEDGED_DEPTH = 4;
const PRESSED_DEPTH = 12;

const PARTS = {
  hero: "[data-hero]",
  logos: "[data-hero] [data-logo]",
  letters: "[data-letters]",
  solids: "[data-solid]",
  swings: "[data-swings]",
  landing: "[data-landing]",
  holds: "[data-holds]",
};

const STEP = 1000 / 120;
const LOGO = 0b0010;
const THING = 0b0100;
const EDGE = 0b1000;
const LANDING = 0b10000;
const SOLID = LOGO | THING | EDGE | LANDING;
const GHOST = LOGO | EDGE;

type Place = { x: number; y: number; angle: number };

type Logo = {
  el: HTMLElement;
  body: Matter.Body;
  before: Place;
  size: number;
  home: Place;
  touching: boolean;
  flight: "rising" | "returning" | "over";
  slide: -1 | 0 | 1;
  slid: number;
  slidFrom: number;
};

type Hung = {
  el: HTMLElement;
  body: Matter.Body;
  before: Place;
  x: number;
  y: number;
  rest: number;
  reach: number;
  half: number;
  limit: number;
  weight: number;
  lean: number;
  speed: number;
};

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const placeOf = ({ position, angle }: Matter.Body): Place => ({ x: position.x, y: position.y, angle });
const readAngle = (value: string) => radians(Number.parseFloat(value) || 0);

function letterBoxes(heading: HTMLElement) {
  const style = getComputedStyle(heading);
  const size = Number.parseFloat(style.fontSize);
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  const line = context.measureText("x");
  const content = line.fontBoundingBoxAscent + line.fontBoundingBoxDescent;
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const boxes: DOMRect[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent ?? "";
    for (let index = 0; index < text.length; index++) {
      const letter = text[index] ?? "";
      if (!letter.trim()) continue;
      range.setStart(walker.currentNode, index);
      range.setEnd(walker.currentNode, index + 1);
      const rect = range.getBoundingClientRect();
      if (!rect.width) continue;
      const ink = context.measureText(letter);
      const baseline = rect.top + (rect.height - content) / 2 + line.fontBoundingBoxAscent;
      const top = baseline - ink.actualBoundingBoxAscent;
      const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
      boxes.push(new DOMRect(rect.left, top, rect.width, height));
    }
  }
  return boxes;
}

export function startLogoPhysics() {
  if (import.meta.env.DEV) {
    for (const selector of Object.values(PARTS)) {
      if (!document.querySelector(selector)) console.warn(`Logo physics: nothing on the page matches ${selector}`);
    }
  }
  const hero = document.querySelector<HTMLElement>(PARTS.hero);
  const landing = document.querySelector<HTMLElement>(PARTS.landing);
  const originals = [...document.querySelectorAll<HTMLElement>(PARTS.logos)];
  if (!hero || !landing || originals.length === 0) return;

  const engine = Engine.create({ gravity: { x: 0, y: 2.1 }, positionIterations: 8 });
  const layer = document.createElement("div");
  layer.className = "logo-layer";
  layer.ariaHidden = "true";

  let logos: Logo[] = [];
  let hung: Hung[] = [];
  let things: Matter.Body[] = [];
  let ledges: Matter.Body[] = [];
  let floor: Matter.Body;
  let floorTop = 0;
  let shelf = { left: 0, right: 0, bottom: 0 };
  let heroBottom = 0;
  let landingTop = 0;
  let carryEnd = 0;
  let width = 0;
  let frame = 0;
  let lastTime = 0;
  let unspent = 0;
  let calm = 0;
  let awake = 0;
  let snapshot: Place[] = [];
  let grip: Matter.Constraint | null = null;
  let pointer = { x: 0, y: 0 };
  let builtFor = "";
  const isAtTop = () => scrollY < 24;
  let wasFloating = isAtTop();

  const logoElements = originals.map((el) => el.cloneNode(true) as HTMLElement);
  let homes: Array<{ left: number; top: number; size: number; angle: number }> = [];
  for (const el of originals) el.style.visibility = "hidden";

  function measureHomes() {
    homes = originals.map((el) => {
      const { left, top, width: size } = el.getBoundingClientRect();
      const angle = readAngle(getComputedStyle(el).getPropertyValue("--rot"));
      return { left, top: top + scrollY, size, angle };
    });
    for (const [index, el] of logoElements.entries()) {
      el.style.width = el.style.height = `${homes[index]!.size}px`;
    }
  }

  const section = landing.closest("section")!;
  const layout = () => `${document.body.offsetWidth} ${Math.round(section.getBoundingClientRect().top + scrollY)}`;

  function build() {
    Composite.clear(engine.world, false);
    measureHomes();
    for (const { el } of hung) el.style.translate = el.style.rotate = "";
    width = document.documentElement.clientWidth;
    heroBottom = hero!.getBoundingClientRect().bottom + scrollY;

    const held = landing!.closest<HTMLElement>(PARTS.holds);
    if (held) held.style.position = "static";
    const landingLetters = letterBoxes(landing!);
    held?.style.removeProperty("position");
    const letterRange = {
      left: Math.min(...landingLetters.map((box) => box.left)),
      right: Math.max(...landingLetters.map((box) => box.right)),
    };
    const lastTop = Math.max(...landingLetters.map((box) => box.top));
    const baseline = Math.min(
      ...landingLetters.filter((box) => box.top > lastTop - 3).map((box) => box.bottom),
    );
    shelf = { ...letterRange, bottom: baseline + scrollY };
    floorTop = Math.min(floorTop || scrollY + innerHeight, shelf.bottom);

    const solid = (category: number) => (rect: DOMRect) =>
      Bodies.rectangle(
        rect.left + rect.width / 2,
        rect.top + scrollY + rect.height / 2,
        rect.width,
        rect.height,
        { isStatic: true, friction: 0.6, collisionFilter: { category, mask: LOGO } },
      );
    const letters = [...document.querySelectorAll<HTMLElement>(PARTS.letters)].flatMap(letterBoxes);
    carryEnd = Math.max(heroBottom, ...letters.map((box) => box.bottom + scrollY));
    const blocks = [...document.querySelectorAll<HTMLElement>(PARTS.solids)].map((el) => el.getBoundingClientRect());
    const statics = [...letters, ...blocks].filter((rect) => rect.width > 0).map(solid(THING));
    ledges = landingLetters.filter((rect) => rect.width > 0).map(solid(LANDING));

    hung = [...document.querySelectorAll<HTMLElement>(PARTS.swings)].map((el) => {
      const rect = el.getBoundingClientRect();
      const rest = readAngle(getComputedStyle(el).rotate);
      const x = rect.left + rect.width / 2;
      const y = rect.top + scrollY + rect.height / 2;
      const small = el.dataset.swings === "small";
      const body = Bodies.rectangle(x, y, el.offsetWidth, el.offsetHeight, {
        isStatic: true,
        friction: 0.3,
        chamfer: { radius: small ? el.offsetWidth * 0.25 : 12 },
        collisionFilter: { category: THING, mask: LOGO },
      });
      Body.setAngle(body, rest);
      return {
        el,
        body,
        before: placeOf(body),
        x,
        y,
        rest,
        reach: el.offsetHeight / 2,
        half: el.offsetWidth / 2,
        limit: radians(small ? 3 : 1.2),
        weight: small ? 1 : 6,
        lean: 0,
        speed: 0,
      };
    });
    things = [...statics, ...hung.map(({ body }) => body)];

    const wall = (x: number) =>
      Bodies.rectangle(x, shelf.bottom / 2, 400, shelf.bottom * 4, {
        isStatic: true,
        collisionFilter: { category: EDGE, mask: LOGO },
      });
    floor = Bodies.rectangle(width / 2, 0, width * 3, 1000, {
      isStatic: true,
      friction: 0.7,
      collisionFilter: { category: EDGE, mask: LOGO },
    });
    Composite.add(engine.world, [...things, ...ledges, floor, wall(EDGE_INSET - 200), wall(width - EDGE_INSET + 200)]);

    landingTop = Math.min(...landingLetters.map((box) => box.top)) + scrollY;
    const previous = new Map(logos.map((logo) => [logo.el, logo]));
    logos = logoElements.map((el, index) => {
      const { left, top, size, angle } = homes[index]!;
      const home = { x: left + size / 2, y: top + size / 2, angle };
      const { body: old, flight = "over" } = previous.get(el) ?? {};
      const body = Bodies.rectangle(
        Math.min(old?.position.x ?? home.x, width - size / 2),
        old?.position.y ?? home.y,
        size,
        size,
        {
          chamfer: { radius: size * 0.25 },
          angle: old?.angle ?? angle,
          restitution: 0.3,
          friction: 0.6,
          frictionStatic: 0.8,
          frictionAir: 0.01,
          density: 0.0022,
          collisionFilter: { category: LOGO, mask: old ? SOLID : GHOST },
        },
      );
      if (old && flight === "rising") Body.setVelocity(body, old.velocity);
      Composite.add(engine.world, body);
      if (grip && old && grip.bodyB === old) grip.bodyB = body;
      return { el, body, before: placeOf(body), size, home, touching: false, flight, slide: 0, slid: 0, slidFrom: 0 };
    });
    if (previous.size > 0) separate(logos.map(({ body }) => body));
    if (grip) Composite.add(engine.world, grip);
    builtFor = layout();
  }

  function separate(bodies: Matter.Body[]) {
    const isSunk = (body: Matter.Body) =>
      body.bounds.max.y > shelf.bottom + WEDGED_DEPTH ||
      Query.collides(body, ledges).some(({ depth }) => depth > WEDGED_DEPTH);
    const liftOnto = (body: Matter.Body, top: number) =>
      Body.setPosition(body, { x: body.position.x, y: body.position.y + top - body.bounds.max.y });

    const lowestFirst = [...bodies].sort((a, b) => b.position.y - a.position.y);
    const sunk = lowestFirst.filter(isSunk);
    for (const body of sunk) liftOnto(body, landingTop);
    const placed: Matter.Body[] = [];
    for (const body of [...lowestFirst.filter((body) => !sunk.includes(body)), ...sunk]) {
      const inTheWay = () => placed.find((other) => Query.collides(body, [other]).some(({ depth }) => depth > PRESSED_DEPTH));
      for (let other = inTheWay(); other; other = inTheWay()) liftOnto(body, other.bounds.min.y);
      placed.push(body);
    }
  }

  const findPair = <T extends { body: Matter.Body }>(list: T[], pair: Matter.Pair) =>
    list.find(({ body }) => body === pair.bodyA || body === pair.bodyB);

  Events.on(engine, "collisionStart", ({ pairs }) => {
    for (const pair of pairs) {
      const target = findPair(hung, pair);
      const logo = findPair(logos, pair);
      if (!target || !logo || logo.body.speed < 2) continue;
      const arm = clamp((logo.body.position.x - target.x) / target.half, 1);
      const force = (Math.min(logo.body.speed, 22) / 22) * (logo.size / 140) * 2.2;
      target.speed += (arm * force) / target.weight;
    }
  });

  Events.on(engine, "collisionActive", ({ pairs }) => {
    for (const pair of pairs) {
      for (const logo of logos) {
        if (logo.body !== pair.bodyA && logo.body !== pair.bodyB) continue;
        // The types do not know the count. Places in the list after it are empty or old.
        const { supports, supportCount } = pair.collision as Matter.Collision & { supportCount: number };
        if (supports.slice(0, supportCount).some(({ y }) => y > logo.body.position.y)) logo.touching = true;
      }
    }
  });

  function hover(logo: Logo) {
    const { body, home } = logo;
    logo.flight = "over";
    body.collisionFilter.mask = 0;
    body.force.y -= body.mass * engine.gravity.y * engine.gravity.scale;
    const turn = home.angle - body.angle;
    Body.setVelocity(body, {
      x: body.velocity.x * 0.88 + (home.x - body.position.x) * 0.012,
      y: body.velocity.y * 0.88 + (home.y - body.position.y) * 0.012,
    });
    Body.setAngularVelocity(
      body,
      body.angularVelocity * 0.88 + Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.012,
    );
  }

  function release() {
    for (const { body } of logos) {
      Body.setVelocity(body, { x: (Math.random() - 0.5) * 5, y: 0 });
      Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.08);
    }
  }

  function meet({ body }: Logo, throughThings = false) {
    const mask = body.collisionFilter.mask ?? 0;
    const inThings = Query.collides(body, things);
    const inLedges = Query.collides(body, ledges);
    const slow = grip?.bodyB !== body && body.speed < 0.6;
    const meets = (kind: number, inside: Matter.Collision[]) => {
      const stuck = slow && inside.some(({ depth }) => depth > WEDGED_DEPTH);
      return !stuck && (mask & kind || inside.length === 0) ? kind : 0;
    };
    body.collisionFilter.mask = GHOST | (throughThings ? 0 : meets(THING, inThings)) | meets(LANDING, inLedges);
    return [
      ...(body.collisionFilter.mask & THING ? [] : inThings),
      ...(body.collisionFilter.mask & LANDING ? [] : inLedges),
    ];
  }

  function wayOut({ body, size }: Logo, side: -1 | 1) {
    const half = size / 2;
    const { x, y } = body.position;
    const blocks = [...things, ...ledges].filter(({ bounds: { min, max } }) => min.y < y + half - 1 && max.y > y - half + 1);
    let at = x;
    while (at - half > EDGE_INSET && at + half < width - EDGE_INSET) {
      const block = blocks.find(({ bounds: { min, max } }) => min.x < at + half - 1 && max.x > at - half + 1);
      if (!block) return Math.abs(at - x);
      at = side < 0 ? block.bounds.min.x - half : block.bounds.max.x + half;
    }
    return Infinity;
  }

  function fall(logo: Logo) {
    const { body, size } = logo;
    if (logo.flight === "rising") {
      body.collisionFilter.mask = GHOST;
      if (body.velocity.y < 0) return;
      logo.flight = "returning";
    }
    const { x, y } = body.position;
    if (y >= Math.min(scrollY + size, landingTop - size)) logo.flight = "over";
    const leftBehind = y < scrollY - size && y < heroBottom;
    const outOfView = leftBehind || logo.flight === "returning";
    const inside = meet(logo, outOfView);

    if (logo.slide) logo.slid++;
    if (body.collisionFilter.mask === SOLID || outOfView) logo.slide = logo.slid = 0;
    else if (inside.length > 0 && body.speed < 1.5) {
      logo.slide ||= wayOut(logo, -1) < wayOut(logo, 1) ? -1 : 1;
      const reach = EDGE_INSET + size * 0.65;
      const atEdge = logo.slide < 0 ? x < reach : x > width - reach;
      if (!logo.slid || y > logo.slidFrom + size) {
        logo.slid = 0;
        logo.slidFrom = y;
      }
      const inLanding = !(body.collisionFilter.mask! & LANDING);
      if (!atEdge && (inLanding || logo.slid < MAX_SLIDE_STEPS)) Body.setVelocity(body, { x: logo.slide * 3, y: body.velocity.y });
    }
    const inset = size * 0.3;
    const drift = Math.max(shelf.left + inset - x, 0) + Math.min(shelf.right - inset - x, 0);
    if (drift && y > heroBottom && body.speed > 1) {
      const pull = Math.sign(drift) * Math.min(Math.abs(drift) + 80, 300);
      body.force.x += pull * body.mass * 0.0000075;
    }
    if (body.speed > 2) {
      const tilt = Math.atan2(Math.sin(body.angle), Math.cos(body.angle));
      Body.setAngularVelocity(body, body.angularVelocity * 0.995 - tilt * 0.0011);
    }
  }

  function swing(item: Hung) {
    const { body, x, y, rest, reach, limit } = item;
    if (!item.lean && !item.speed) return;
    const dt = STEP / 1000;
    item.speed += (-item.lean * 130 - item.speed * 15) * dt;
    item.lean += item.speed * dt;
    if (Math.abs(item.lean) > limit) {
      item.lean = clamp(item.lean, limit);
      item.speed *= -0.2;
    }
    if (Math.abs(item.lean) < 0.0004 && Math.abs(item.speed) < 0.004) item.lean = item.speed = 0;
    const angle = rest + item.lean;
    Body.setPosition(body, {
      x: x - Math.sin(item.lean) * reach,
      y: y - (1 - Math.cos(item.lean)) * reach,
    });
    Body.setAngle(body, angle);
  }

  function step(floating: boolean) {
    for (const item of [...logos, ...hung]) item.before = placeOf(item.body);
    for (const logo of logos) {
      const held = grip?.bodyB === logo.body;
      if (held || floating) logo.slide = logo.slid = 0;
      if (held) meet(logo);
      else if (floating) hover(logo);
      else fall(logo);
    }
    for (const logo of logos) {
      const { body, touching } = logo;
      logo.touching = false;
      if (!touching || body.speed > 0.6 || grip?.bodyB === body) continue;
      Body.setVelocity(body, { x: body.velocity.x * 0.8, y: body.velocity.y * 0.8 });
      Body.setAngularVelocity(body, body.angularVelocity * 0.8);
    }
    for (const item of hung) swing(item);
    if (grip) pull(grip);
    Engine.update(engine, STEP);
    for (const { body } of logos) keepOnPage(body, floating);
  }

  function pull({ pointA, pointB, bodyB }: Matter.Constraint) {
    const held = { x: bodyB!.position.x + pointB.x, y: bodyB!.position.y + pointB.y };
    const [x, y] = [pointer.x + scrollX - held.x, pointer.y + scrollY - held.y];
    const share = Math.min(1, MAX_PULL / Math.hypot(x, y));
    pointA.x = held.x + x * share;
    pointA.y = held.y + y * share;
  }

  function keepOnPage(body: Matter.Body, floating: boolean) {
    const x = Math.max(EDGE_INSET, Math.min(width - EDGE_INSET, body.position.x));
    const y = Math.max(0, floating ? body.position.y : Math.min(body.position.y, floorTop));
    if (x === body.position.x && y === body.position.y) return;
    Body.setPosition(body, { x, y });
    Body.setVelocity(body, {
      x: x === body.position.x ? body.velocity.x : 0,
      y: y === body.position.y ? body.velocity.y : 0,
    });
  }

  function drawnPlace({ body, before }: Logo | Hung) {
    const share = unspent / STEP;
    const between = (from: number, to: number) => from + (to - from) * share;
    const { x, y, angle } = placeOf(body);
    return { x: between(before.x, x), y: between(before.y, y), angle: between(before.angle, angle) };
  }

  function render() {
    for (const logo of logos) {
      const { x, y, angle } = drawnPlace(logo);
      logo.el.style.transform = `translate3d(${x - logo.size / 2}px, ${y - logo.size / 2}px, 0) rotate(${angle}rad)`;
    }
    for (const item of hung) {
      const { x, y, angle } = drawnPlace(item);
      item.el.style.translate = `${x - item.x}px ${y - item.y}px`;
      item.el.style.rotate = `${angle}rad`;
    }
  }

  function tick(time: number) {
    const floating = isAtTop();
    const carried = scrollY + innerHeight;
    const screenEnd = carried > carryEnd ? shelf.bottom : Math.min(carried, shelf.bottom);
    const lowest = wasFloating ? Math.max(...logos.map(({ body }) => body.bounds.max.y)) : 0;
    floorTop = floating ? screenEnd : Math.max(floorTop, screenEnd, Math.min(lowest, shelf.bottom));
    Body.setPosition(floor, { x: width / 2, y: floorTop + 500 });

    if (wasFloating && !floating) release();
    wasFloating = floating;
    const elapsed = Math.min(time - lastTime, 34);
    lastTime = time;
    for (unspent += elapsed; unspent >= STEP; unspent -= STEP) step(floating);
    render();

    const swinging = hung.some(({ lean, speed }) => lean || speed);
    awake += elapsed;
    calm = grip || swinging || hasMoved() ? 0 : calm + elapsed;
    const falling = logos.some(({ body, touching }) => !touching || body.speed > 1);
    const done = calm > 500 || (!grip && awake > (falling ? 15_000 : 7000));
    frame = done ? 0 : requestAnimationFrame(tick);
  }

  function hasMoved() {
    const moved = logos.some(({ body }, index) => {
      const last = snapshot[index];
      return (
        !last ||
        Math.hypot(body.position.x - last.x, body.position.y - last.y) > 1.5 ||
        Math.abs(body.angle - last.angle) > 0.02
      );
    });
    if (moved) snapshot = logos.map(({ body }) => placeOf(body));
    return moved;
  }

  function wake() {
    calm = awake = 0;
    if (frame) return;
    lastTime = performance.now();
    unspent = 0;
    frame = requestAnimationFrame(tick);
  }

  function toss() {
    for (const logo of logos) {
      const { body, touching, flight } = logo;
      const canJump = touching || !frame || isAtTop();
      if (grip?.bodyB === body || flight === "rising" || !canJump) continue;
      logo.flight = "rising";
      logo.slide = logo.slid = 0;
      Body.setVelocity(body, { x: (Math.random() - 0.5) * 16, y: -24 });
      Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.35);
    }
    wake();
  }

  function grab(event: PointerEvent, logo: Logo) {
    const { el, body } = logo;
    if (event.pointerType === "touch" || event.button !== 0 || grip) return;
    event.preventDefault();
    logo.flight = "over";
    el.setPointerCapture(event.pointerId);
    pointer = { x: event.clientX, y: event.clientY };
    const point = { x: event.pageX, y: event.pageY };
    grip = Constraint.create({
      pointA: point,
      bodyB: body,
      pointB: { x: point.x - body.position.x, y: point.y - body.position.y },
      length: 0,
      stiffness: 0.12,
      damping: 0.08,
    });
    Composite.add(engine.world, grip);
    const move = (next: PointerEvent) => {
      pointer = { x: next.clientX, y: next.clientY };
      wake();
    };
    const drop = () => {
      if (grip) Composite.remove(engine.world, grip);
      grip = null;
      el.removeEventListener("pointermove", move);
      wake();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", drop, { once: true });
    wake();
  }

  for (const [index, el] of logoElements.entries()) {
    el.addEventListener("pointerdown", (event) => grab(event, logos[index]!));
    layer.append(el);
  }
  document.body.append(layer);

  build();
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", wake);
  let resize = 0;
  new ResizeObserver(() => {
    clearTimeout(resize);
    resize = window.setTimeout(() => {
      if (builtFor === layout()) return;
      build();
      wake();
    }, 150);
  }).observe(document.body);
  render();
  wake();
  return { toss };
}

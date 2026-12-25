// All copy, links and facts on the site. Components read from here and add only layout.

export interface Link {
  label: string;
  href: string;
}

export type LogoId = "react" | "typescript" | "nextjs" | "tailwind" | "redux" | "node";

export interface Tile {
  logo: LogoId;
  name: string;
  caption: string;
}

export interface StoryStep {
  title: string;
  text: string;
}

/** One place the change goes through, with what happens there. */
export interface StoryStop {
  lane: string;
  steps: StoryStep[];
}

export interface Project {
  id: "dino" | "typing" | "seats" | "portfolio-3d";
  name: string;
  line: string;
  /** Address of the playable build. */
  demo?: string;
}

export interface Job {
  employer: string;
  role: string;
  dates: string;
  line?: string;
}

export interface Quote {
  text: string;
  by: string;
}

const github = "https://github.com/khalid-ashraf";
const linkedin = "https://linkedin.com/in/khalidashraf95";
const email = "mailto:dev.ashraf95@gmail.com";

export const page = {
  title: "Khalid Ashraf, Senior UI Engineer",
  description: "I'm Khalid, a frontend engineer. React and TypeScript, mostly. This site is for fun.",
};

export const nav: { brand: string; links: Link[] } = {
  brand: "Khalid",
  links: [
    { label: "Work", href: "#work" },
    { label: "Experience", href: "#experience" },
    { label: "GitHub", href: github },
  ],
};

// Headings that break in fixed places are lists of lines.

export const hero: { heading: string[]; intro: string; buttons: Link[] } = {
  heading: ["I build interfaces.", "Some of them", "bounce."],
  intro: "I'm Khalid, a frontend engineer. React and TypeScript, mostly. This site is for fun.",
  buttons: [
    { label: "See the work", href: "#work" },
    { label: "GitHub", href: github },
  ],
};

export const stack: { heading: string[]; tiles: Tile[]; button: string } = {
  heading: ["Bring your", "own bugs."],
  tiles: [
    { logo: "react", name: "React", caption: "// one more re-render" },
    { logo: "typescript", name: "TypeScript", caption: "as any // just once" },
    { logo: "nextjs", name: "Next.js", caption: '"use client" // again' },
    { logo: "tailwind", name: "Tailwind CSS", caption: "p-4 p-[17px] p-4" },
    { logo: "redux", name: "Redux", caption: "dispatch(addButton())" },
    { logo: "node", name: "Node.js", caption: "rm -rf node_modules" },
  ],
  button: "Make a mess",
};

export const story: { heading: string[]; prompt: string; stops: StoryStop[] } = {
  heading: ["How a small", "change ships."],
  /** Typed on the first stop, before its steps. */
  prompt: "Just a small button change. Should take five minutes.",
  stops: [
    {
      lane: "My laptop",
      steps: [
        { title: "Me", text: "Changes the button." },
        { title: "Me", text: "Works on my machine." },
      ],
    },
    { lane: "CI", steps: [{ title: "CI", text: "Not on mine." }] },
    { lane: "Production", steps: [{ title: "Production", text: "Still serving the old button." }] },
    {
      lane: "My laptop",
      steps: [{ title: "Shipped", text: "It was the cache. Five minutes, plus the afternoon." }],
    },
  ],
};

export const work: { heading: string; projects: Project[] } = {
  heading: "Go on, press Play.",
  projects: [
    { id: "dino", name: "Dino game", line: "A dino, a canvas, no excuses.", demo: "/demos/dino/index.html" },
    { id: "typing", name: "Typing test", line: "Type fast. Be judged.", demo: "/demos/typing/index.html" },
    { id: "seats", name: "Seat booking", line: "Pick a seat. Pay nothing.", demo: "/demos/seats/index.html" },
    { id: "portfolio-3d", name: "3D portfolio", line: "My old portfolio. It spins." },
  ],
};

export const experience: { sentence: (string | { employer: string })[]; jobs: Job[] } = {
  sentence: [
    "I'm a Senior UI Engineer at ",
    { employer: "Viamagus" },
    ". Before that, I built interfaces for ",
    { employer: "Experian" },
    ", ",
    { employer: "Analog Devices" },
    " and ",
    { employer: "Wells Fargo" },
    ", and at ",
    { employer: "Cleveland State University" },
    ".",
  ],
  jobs: [
    {
      employer: "Viamagus",
      role: "Senior UI Engineer",
      dates: "Sep 2026 - Present",
      line: "Built a 64-column data grid. On purpose.",
    },
    {
      employer: "Experian",
      role: "Front End React Engineer",
      dates: "Feb 2026 - Jul 2026",
      line: "Connected an AI chatbot to a site builder, so people could edit pages by asking.",
    },
    {
      employer: "Analog Devices",
      role: "Front End Engineer",
      dates: "Jan 2024 - Jun 2025",
      line: "React, Next.js and a lot of Redux.",
    },
    {
      employer: "Wells Fargo",
      role: "Front End Engineer",
      dates: "Jun 2022 - Dec 2023",
      line: "Fixed over 50 critical issues and built a real-time chatbot.",
    },
    { employer: "Cleveland State University", role: "Student Worker", dates: "Aug 2020 - May 2022" },
  ],
};

export const quotes: { heading: string; items: Quote[] } = {
  heading: "Praise from things that can't talk.",
  items: [
    { text: "Unexpected any. Unexpected any.", by: "ESLint" },
    { text: "Passed on the fourth try. Nobody changed anything.", by: "CI" },
    { text: "…", by: "Rubber duck, senior consultant" },
    { text: "I'm not heavy. I'm thorough.", by: "node_modules" },
    { text: "Five minutes, it says here.", by: "git blame" },
    { text: "Works.", by: "localhost" },
  ],
};

export const contact: { heading: string[]; links: Link[] } = {
  heading: ["Your bugs deserve", "better than a backlog."],
  links: [
    { label: "Email", href: email },
    { label: "LinkedIn", href: linkedin },
    { label: "GitHub", href: github },
  ],
};

export const footer = {
  credit: "Physics and layout ideas adapted from T3 Code (MIT). Not affiliated.",
};

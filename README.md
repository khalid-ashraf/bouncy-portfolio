# Bouncy portfolio

Khalid Ashraf's personal portfolio, built for fun with [Astro](https://astro.build).

## Setup

You need Node 26.15.1 or a later 26, pnpm 10, and Google Chrome for the tests.

```sh
pnpm install
```

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Starts the site for development |
| `pnpm build` | Builds the site into `dist/` |
| `pnpm preview` | Serves the last build |
| `pnpm lint` | Looks for mistakes such as a forgotten `await` or unused code |
| `pnpm check` | Checks the types |
| `pnpm test` | Runs the browser tests against the last build |
| `pnpm test:all` | Runs the same tests in three parts: the ones without a tag, then the ones that depend on real time (`@timing`), both up to four at once, and then the ones that measure speed or smoothness (`@speed`) alone |
| `pnpm verify` | Runs the linter, the type check, the build and all tests, and stops at the first part that fails. It shows only the failures and the totals. If the same files already passed in the last 12 hours, it only builds. `pnpm verify --fresh` always runs everything |
| `pnpm build:demos` | Rebuilds the playable projects in `public/demos/`. Needs their repos next to this one, in `../react/` and `../prac/`. Run it again after changing the colours, fonts or focus ring in `global.css` |
| `pnpm screenshots` | Takes the pictures of the projects in `src/assets/projects/` again. Needs the built 3D portfolio in `../3d_porfolio/dist` and an internet connection for its font |

## Licences

Third-party licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

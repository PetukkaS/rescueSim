# Repository instructions

- Keep the simulation in pure TypeScript under `src/model`. Browser messages and rendering belong outside the model.
- Keep event order, fuel accounting and seed derivation deterministic. Cover changes to model behavior with targeted Vitest cases.
- Before a release, run `npm test`, `npm run typecheck` and `npm run build`. Smoke-test the preview under the Pages subpath.
- Keep the original thesis PDF local. Publish only after explicit authorization.

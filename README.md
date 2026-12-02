# RescueSim

RescueSim is an educational thesis demonstration of probabilistic helicopter rescue coverage and finite-fleet evacuation. It is an experimental model unsuitable for real rescue planning, flight dispatch, emergency advice or aircraft performance decisions.

## Run locally

Use Node.js 26 LTS. The application was tested with Node 26.13.1 and npm 11.20.0 on Windows.

```sh
npm ci
npm run dev
npm run test
npm run typecheck
npm run build
npm run preview
```

Open the URL Vite prints. The default development and preview base is `/rescueSim/`. Choose a preset, run **Coverage** to inspect grid cells, or use **Operation** to run once or run a Monte Carlo batch. In either mode, enable policy comparison to run both dispatch rules. Operation plays the recorded first trial of the selected policy. Scenario data stays in browser storage and can be imported and exported as versioned JSON. Results also export as aggregate and grid/site CSV.

See [Methodology](METHODOLOGY.md), [Roadmap](ROADMAP.md) and [Third-party notices](public/THIRD_PARTY_NOTICES.txt).

## Publish to GitHub Pages

1. After publication is approved, create or select the target GitHub repository. If the checkout has no remote, run `git remote add origin https://github.com/OWNER/REPOSITORY.git` with the actual repository URL.
2. In the repository's **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
3. Stage and commit the application. Keep the original thesis PDF local.

   ```sh
   git add .github .gitignore AGENTS.md index.html METHODOLOGY.md package.json package-lock.json public README.md ROADMAP.md src tsconfig.json vite.config.ts
   git commit -m "Build RescueSim MVP"
   git push -u origin main
   ```

   The workflow tests, builds and deploys. To redeploy, run **Deploy RescueSim to GitHub Pages** from **Actions**, selecting `main`.
4. Open the URL reported by the deployment job. It uses the project path from GitHub Pages. Pull requests run the checks and build only.

[GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

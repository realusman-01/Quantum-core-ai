# Studio browser preview

Open a project with a standalone App.jsx or App.tsx default export and press Run. A project with index.html should use a local module entry such as the following.

```html
<div id="root"></div>
<script type="module" src="/src/main.tsx"></script>
```

```tsx
import { createRoot } from "react-dom/client";
import { useState } from "react";
import clsx from "clsx";

function Counter() {
  const [count, setCount] = useState<number>(0);
  return <button className={clsx("counter")} onClick={() => setCount(count + 1)}>{count}</button>;
}

createRoot(document.getElementById("root")!).render(<Counter />);
```

The iframe runs a local browser bundle. It supports React 18.3.1, react-dom/client, clsx and dayjs. Static relative imports, @/ under src, plain CSS and JSON are supported. Use explicit paths when names collide. TypeScript types are stripped without type checking. Run again after manual edits.

Only the selected entry runs in framework mode. Other HTML script tags are removed. No npm lifecycle scripts, arbitrary package installation, Node server, Vite plugins, Next.js server rendering or asset pipeline run here. Browser sandboxing isolates the parent DOM but does not guarantee network isolation or resource limits. Keep credentials out of project code.

## Maintainers

From preview-runtime run npm ci --ignore-scripts and npm run build. Commit the resulting vendor/studio-runtime.js with the source and lockfile. Update NOTICES.txt when bundled dependencies change. The main application does not need a build step.

Run node tests/studio-runtime-ui.cjs from the repository root with Playwright installed. Set STUDIO_CHROMIUM_PATH to use a system Chromium executable.

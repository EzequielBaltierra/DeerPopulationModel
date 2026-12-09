import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'

// Preserve the optional local deer animation in workspaces with the source asset.
export default defineConfig({
  define: {
    __WENDELL_HAS_DEER__: JSON.stringify(existsSync(new URL('./public/models/deer.glb', import.meta.url))),
  },
})

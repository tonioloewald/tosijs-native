/*
  Dev server and site build, on tosijs-ui's doc system.

    bun bin/site.ts            # dev server
    bun bin/site.ts --build    # build and exit (0/1)
*/
import { buildSite, devServer } from 'tosijs-ui/site'
import config from '../tosijs-site.config'

if (process.argv.includes('--build')) {
  await buildSite(config)
} else {
  await devServer(config)
}

import { defineConfig } from 'vite';
import { flightPwa } from './build/flightPwa.js';

export default defineConfig({
  base: './',
  plugins: [flightPwa()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /three\.core\.js$/ },
            { name: 'three-renderer', test: /three\.module\.js$/ },
            { name: 'network', test: /node_modules[\\/](?:@trystero-p2p[\\/]|trystero[\\/])/ },
          ],
        },
      },
    },
  },
});

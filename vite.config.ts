import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const productionDemoGateway = path.resolve(dirname, 'src/services/demoDataGateway.production.ts');

export default defineConfig(({ mode }) => {
  const isTestMode = mode === 'test' || process.env.NODE_ENV === 'test';
  const isProductionAppMode = !isTestMode && process.env.VITE_APP_MODE === 'production';

  return {
    plugins: [react()],
    resolve: {
      alias: isProductionAppMode
        ? [
            {
              find: './demoDataGateway',
              replacement: productionDemoGateway
            }
          ]
        : []
    },
    server: {
      port: 5173
    },
    test: {
      setupFiles: ['./tests/setupEnv.ts'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/release/**', '**/playwright-report/**', '**/test-results/**']
    },
    build: {
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
            if (id.includes('/react-router-dom/') || id.includes('/@remix-run/')) return 'vendor-router';
            if (id.includes('/zustand/') || id.includes('/dayjs/')) return 'vendor-utils';

            if (
              id.includes('/@ant-design/charts/') ||
              id.includes('/@antv/g2/') ||
              id.includes('/@antv/scale/') ||
              id.includes('/@antv/util/') ||
              id.includes('/@antv/vendor/') ||
              id.includes('/@antv/g-lite/') ||
              id.includes('/@antv/g-canvas/') ||
              id.includes('/@antv/g-svg/') ||
              id.includes('/@antv/g/') ||
              id.includes('/@antv/component/') ||
              id.includes('/@antv/g-math/')
            ) {
              return 'vendor-charts-antv';
            }

            if (
              id.includes('/lodash/') ||
              id.includes('/html2canvas/') ||
              id.includes('/gl-matrix/') ||
              id.includes('/d3-') ||
              id.includes('/fecha/')
            ) {
              return 'vendor-charts-utils';
            }

            if (
              id.includes('/antd/') ||
              id.includes('/@ant-design/icons/') ||
              id.includes('/@ant-design/cssinjs/') ||
              id.includes('/@ant-design/colors/') ||
              id.includes('/rc-')
            ) {
              return 'vendor-antd';
            }

            return undefined;
          }
        }
      }
    }
  };
});

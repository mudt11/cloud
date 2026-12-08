import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const webDirectory = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, webDirectory, 'MINIBANK_');

  return {
    plugins: [react()],
    server: {
      proxy: {
        '^/api/v1/(auth|users)([/?]|$)': env.MINIBANK_USER_API_URL?.trim() || 'http://127.0.0.1:3001',
        '^/api/v1/(accounts|admin/accounts)([/?]|$)': env.MINIBANK_ACCOUNT_API_URL?.trim() || 'http://127.0.0.1:3002',
        '^/api/v1/(transfers|reports)([/?]|$)': env.MINIBANK_TRANSACTION_API_URL?.trim() || 'http://127.0.0.1:3003',
        '^/api/v1/notifications([/?]|$)': env.MINIBANK_NOTIFICATION_API_URL?.trim() || 'http://127.0.0.1:3004',
      },
    },
    build: {
      emptyOutDir: false,
    },
  };
});

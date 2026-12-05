import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.branchchat.app',
  appName: '分支Chat',
  webDir: 'dist',
  backgroundColor: '#0d1117',
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
  server: { androidScheme: 'https' },
};

export default config;

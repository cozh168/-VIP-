const testEnvDefaults: Record<string, string> = {
  APP_MODE: 'demo',
  VITE_APP_MODE: 'demo',
  NODE_ENV: 'test',
  EXTERNAL_PROVIDER_MODE: 'mock',
  SESSION_SECRET: 'laoyou-vip-test-session-secret-20260603',
  REAL_POS_PROVIDER_ENABLED: 'false',
  REAL_CRM_PROVIDER_ENABLED: 'false',
  REAL_WECOM_PROVIDER_ENABLED: 'false',
  REAL_TICNOTE_PROVIDER_ENABLED: 'false',
  REAL_SMS_PROVIDER_ENABLED: 'false',
  REAL_PAYMENT_PROVIDER_ENABLED: 'false',
  REAL_REVIEW_PROVIDER_ENABLED: 'false',
  REAL_LLM_PROVIDER_ENABLED: 'false',
  AI_PROVIDER: ''
};

Object.assign(process.env, testEnvDefaults);

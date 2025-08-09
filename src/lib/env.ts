/**
 * 环境变量配置与验证
 * 确保所有必需的环境变量都已设置，并提供类型安全的访问
 */

type Environment = 'development' | 'production' | 'test';

// Feature Flags 类型定义
interface FeatureFlags {
  FAKE_PROVIDER: boolean;
  FAL_DIRECT: boolean;
  JOBS: boolean;
  ASSET_STORE: 'local' | 'R2';
  PREVIEW: boolean;
  IMAGE_PROMPT_MODE: 'strict' | 'creative';
  ASYNC: boolean;
  AUTH_GOOGLE: boolean;
  FREE_ANON: boolean;
  PAYWALL: boolean;
  VARIANTS: boolean;
  EXTERNAL_API: boolean;
}

// 环境变量配置类型
interface EnvConfig {
  NODE_ENV: Environment;
  APP_ENV: Environment;
  APP_URL: string;
  
  // Feature Flags
  featureFlags: FeatureFlags;
  
  // 服务密钥（仅在需要时验证）
  FAL_KEY?: string;
  FAL_APP_ID?: string;
  
  R2_ENDPOINT?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  R2_PUBLIC_URL?: string;
  
  QSTASH_CURRENT_SIGNING_KEY?: string;
  QSTASH_NEXT_SIGNING_KEY?: string;
  QSTASH_URL?: string;
  QSTASH_TOKEN?: string;
  
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  DATABASE_URL?: string;
  
  PADDLE_ENVIRONMENT?: 'sandbox' | 'production';
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_CLIENT_TOKEN?: string;
  
  OPENAI_API_KEY?: string;
  LLM_MODEL?: string;
  LLM_TIMEOUT_MS?: number;
  LLM_DAILY_BUDGET_USD?: number;
  
  NEXTAUTH_SECRET?: string;
  NEXTAUTH_URL?: string;
  
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
  
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error';
}

/**
 * 解析布尔值环境变量
 */
function parseBoolean(value: string | undefined, defaultValue: boolean = false): boolean {
  if (!value) return defaultValue;
  return value.toLowerCase() === 'true';
}

/**
 * 解析数字环境变量
 */
function parseNumber(value: string | undefined, defaultValue: number): number {
  if (!value) return defaultValue;
  const parsed = Number(value);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * 获取必需的环境变量，如果缺失则抛出错误
 */
function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`必需的环境变量 ${key} 未设置`);
  }
  return value;
}

/**
 * 获取可选的环境变量
 */
function getOptionalEnv(key: string): string | undefined {
  return process.env[key];
}

/**
 * 解析 Feature Flags
 */
function parseFeatureFlags(): FeatureFlags {
  return {
    FAKE_PROVIDER: parseBoolean(process.env.FF_FAKE_PROVIDER, true),
    FAL_DIRECT: parseBoolean(process.env.FF_FAL_DIRECT, false),
    JOBS: parseBoolean(process.env.FF_JOBS, false),
    ASSET_STORE: (process.env.FF_ASSET_STORE as any) || 'local',
    PREVIEW: parseBoolean(process.env.FF_PREVIEW, false),
    IMAGE_PROMPT_MODE: (process.env.FF_IMAGE_PROMPT_MODE as any) || 'strict',
    ASYNC: parseBoolean(process.env.FF_ASYNC, false),
    AUTH_GOOGLE: parseBoolean(process.env.FF_AUTH_GOOGLE, false),
    FREE_ANON: parseBoolean(process.env.FF_FREE_ANON, true),
    PAYWALL: parseBoolean(process.env.FF_PAYWALL, false),
    VARIANTS: parseBoolean(process.env.FF_VARIANTS, false),
    EXTERNAL_API: parseBoolean(process.env.FF_EXTERNAL_API, false),
  };
}

/**
 * 验证环境配置
 */
function validateEnvConfig(): EnvConfig {
  const NODE_ENV = (process.env.NODE_ENV as Environment) || 'development';
  
  // 基础配置始终必需
  const config: EnvConfig = {
    NODE_ENV,
    APP_ENV: (process.env.NEXT_PUBLIC_APP_ENV as Environment) || NODE_ENV,
    APP_URL: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    
    featureFlags: parseFeatureFlags(),
    
    LOG_LEVEL: (process.env.LOG_LEVEL as any) || 'info',
  };

  // 根据 Feature Flags 条件性验证密钥
  if (config.featureFlags.FAL_DIRECT && !config.featureFlags.FAKE_PROVIDER) {
    config.FAL_KEY = getRequiredEnv('FAL_KEY');
    config.FAL_APP_ID = getOptionalEnv('FAL_APP_ID');
  }

  if (config.featureFlags.ASSET_STORE === 'R2') {
    config.R2_ENDPOINT = getRequiredEnv('R2_ENDPOINT');
    config.R2_ACCESS_KEY_ID = getRequiredEnv('R2_ACCESS_KEY_ID');
    config.R2_SECRET_ACCESS_KEY = getRequiredEnv('R2_SECRET_ACCESS_KEY');
    config.R2_BUCKET_NAME = getRequiredEnv('R2_BUCKET_NAME');
    config.R2_PUBLIC_URL = getOptionalEnv('R2_PUBLIC_URL');
  }

  if (config.featureFlags.ASYNC) {
    config.QSTASH_CURRENT_SIGNING_KEY = getRequiredEnv('QSTASH_CURRENT_SIGNING_KEY');
    config.QSTASH_NEXT_SIGNING_KEY = getOptionalEnv('QSTASH_NEXT_SIGNING_KEY');
    config.QSTASH_URL = getRequiredEnv('QSTASH_URL');
    config.QSTASH_TOKEN = getRequiredEnv('QSTASH_TOKEN');
  }

  if (config.featureFlags.AUTH_GOOGLE) {
    config.SUPABASE_URL = getRequiredEnv('NEXT_PUBLIC_SUPABASE_URL');
    config.SUPABASE_ANON_KEY = getRequiredEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    config.SUPABASE_SERVICE_ROLE_KEY = getRequiredEnv('SUPABASE_SERVICE_ROLE_KEY');
    config.DATABASE_URL = getRequiredEnv('DATABASE_URL');
    config.NEXTAUTH_SECRET = getRequiredEnv('NEXTAUTH_SECRET');
    config.NEXTAUTH_URL = getRequiredEnv('NEXTAUTH_URL');
  }

  if (config.featureFlags.PAYWALL) {
    config.PADDLE_ENVIRONMENT = (process.env.PADDLE_ENVIRONMENT as any) || 'sandbox';
    config.PADDLE_API_KEY = getRequiredEnv('PADDLE_API_KEY');
    config.PADDLE_WEBHOOK_SECRET = getRequiredEnv('PADDLE_WEBHOOK_SECRET');
    config.PADDLE_CLIENT_TOKEN = getRequiredEnv('NEXT_PUBLIC_PADDLE_CLIENT_TOKEN');
  }

  // LLM 配置（命名服务）
  if (config.featureFlags.PREVIEW) {
    config.OPENAI_API_KEY = getRequiredEnv('OPENAI_API_KEY');
    config.LLM_MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';
    config.LLM_TIMEOUT_MS = parseNumber(process.env.LLM_TIMEOUT_MS, 1200);
    config.LLM_DAILY_BUDGET_USD = parseNumber(process.env.LLM_DAILY_BUDGET_USD, 10.0);
  }

  // 监控配置（可选）
  config.POSTHOG_KEY = getOptionalEnv('NEXT_PUBLIC_POSTHOG_KEY');
  config.POSTHOG_HOST = getOptionalEnv('NEXT_PUBLIC_POSTHOG_HOST');

  // 速率限制配置（可选）
  config.UPSTASH_REDIS_REST_URL = getOptionalEnv('UPSTASH_REDIS_REST_URL');
  config.UPSTASH_REDIS_REST_TOKEN = getOptionalEnv('UPSTASH_REDIS_REST_TOKEN');
  config.TURNSTILE_SITE_KEY = getOptionalEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY');
  config.TURNSTILE_SECRET_KEY = getOptionalEnv('TURNSTILE_SECRET_KEY');

  return config;
}

// 导出单例配置实例
let _envConfig: EnvConfig | null = null;

export function getEnvConfig(): EnvConfig {
  if (!_envConfig) {
    try {
      _envConfig = validateEnvConfig();
    } catch (error) {
      console.error('环境配置验证失败:', error);
      throw error;
    }
  }
  return _envConfig;
}

// 便捷访问器
export const env = getEnvConfig();
export const featureFlags = env.featureFlags;

// 环境检查工具
export const isDevelopment = env.NODE_ENV === 'development';
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/**
 * 获取已清理的环境变量列表（用于日志/调试，移除敏感信息）
 */
export function getSafeEnvForLogging(): Record<string, any> {
  const config = getEnvConfig();
  return {
    NODE_ENV: config.NODE_ENV,
    APP_ENV: config.APP_ENV,
    APP_URL: config.APP_URL,
    featureFlags: config.featureFlags,
    LOG_LEVEL: config.LOG_LEVEL,
    // 敏感信息用占位符替代
    hasKeys: {
      FAL_KEY: !!config.FAL_KEY,
      OPENAI_API_KEY: !!config.OPENAI_API_KEY,
      DATABASE_URL: !!config.DATABASE_URL,
      PADDLE_API_KEY: !!config.PADDLE_API_KEY,
    }
  };
}
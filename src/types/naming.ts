/**
 * 命名服务相关的类型定义
 * 支持 LLM 生成 Twitter 用户名和 Bio
 */

export interface NamingRequest {
  style: string
  palette: string
  locale?: string // 默认 'en'
  count?: number // 默认 3
  user_context?: string // 用户额外上下文
}

export interface NamingCandidate {
  name: string
  bio: string
  confidence: number // 0-1 置信度
  reasoning?: string // 生成推理（调试用）
}

export interface NamingResult {
  success: boolean
  data?: {
    candidates: NamingCandidate[]
    provider: string // 'openai', 'anthropic', etc.
    model: string
    generation_time_ms: number
    total_tokens?: number
    cost_cents?: number
    cached: boolean
    cache_key?: string
  }
  error?: {
    code: string
    message: string
    details?: any
  }
}

export interface NamingConfig {
  provider: 'openai' | 'anthropic' | 'local'
  model: string
  timeout_ms: number
  max_tokens: number
  temperature: number
  cache_ttl_minutes: number
  daily_budget_usd: number
  fallback_enabled: boolean
}

export const DEFAULT_NAMING_CONFIG: NamingConfig = {
  provider: 'openai',
  model: 'gpt-4o-mini',
  timeout_ms: 30000, // 增加到30秒
  max_tokens: 500,
  temperature: 0.7,
  cache_ttl_minutes: 15,
  daily_budget_usd: 10.0,
  fallback_enabled: false, // S4 阶段不提供本地兜底
}

// 命名约束
export interface NamingConstraints {
  max_name_length: number
  max_bio_length: number
  banned_words: string[]
  required_patterns?: RegExp[]
  forbidden_patterns?: RegExp[]
}

export const DEFAULT_NAMING_CONSTRAINTS: NamingConstraints = {
  max_name_length: 20,
  max_bio_length: 70,
  banned_words: [
    // 商标相关
    'twitter', 'facebook', 'instagram', 'linkedin', 'tiktok',
    'google', 'apple', 'microsoft', 'amazon', 'meta',
    // 不当内容
    'nsfw', 'adult', 'porn', 'sex',
    // 政治极端
    'nazi', 'terrorist', 'extremist',
  ],
  forbidden_patterns: [
    /\b(ceo|founder|official)\s+(of|at)\s+\w+/i, // 禁止冒充公司职位
    /\b(verified|checkmark|blue)\s+(account|user)/i, // 禁止冒充认证
    /@\w+/g, // 禁止包含 @ 符号
    /https?:\/\//g, // 禁止包含 URL
  ]
}

// 缓存相关
export interface NamingCacheEntry {
  key: string
  candidates: NamingCandidate[]
  provider: string
  model: string
  created_at: number
  expires_at: number
  hit_count: number
}

// 预算跟踪
export interface NamingBudgetUsage {
  date: string // YYYY-MM-DD
  total_requests: number
  total_tokens: number
  total_cost_cents: number
  remaining_budget_cents: number
  is_exhausted: boolean
}

// 生成统计
export interface NamingStats {
  total_requests: number
  cache_hits: number
  cache_misses: number
  avg_generation_time_ms: number
  success_rate: number
  budget_usage: NamingBudgetUsage
  provider_stats: {
    [provider: string]: {
      requests: number
      avg_time_ms: number
      success_rate: number
      total_cost_cents: number
    }
  }
}
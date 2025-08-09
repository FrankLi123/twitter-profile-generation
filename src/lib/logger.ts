/**
 * 结构化日志工具
 * 支持不同日志级别，自动脱敏敏感信息
 */

import { env } from './env'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface LogContext {
  [key: string]: any
}

interface LogEntry {
  level: LogLevel
  message: string
  timestamp: string
  context?: LogContext
  userId?: string
  jobId?: string
  requestId?: string
  stage?: string
}

// 敏感字段列表 - 需要脱敏的字段名
const SENSITIVE_FIELDS = [
  'password', 'token', 'key', 'secret', 'api_key', 'apikey',
  'auth', 'authorization', 'credential', 'pass', 'pwd',
  'fal_key', 'openai_api_key', 'paddle_api_key', 'webhook_secret',
  'supabase_service_role_key', 'redis_token', 'turnstile_secret'
]

// 敏感字段值脱敏
function sanitizeValue(key: string, value: any): any {
  if (typeof value === 'string' && SENSITIVE_FIELDS.some(field => 
    key.toLowerCase().includes(field)
  )) {
    return value.length > 8 ? `${value.slice(0, 4)}***${value.slice(-4)}` : '***'
  }
  
  if (typeof value === 'object' && value !== null) {
    return sanitizeObject(value)
  }
  
  return value
}

// 递归脱敏对象
function sanitizeObject(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeObject(item))
  }
  
  if (typeof obj === 'object' && obj !== null) {
    const sanitized: any = {}
    for (const [key, value] of Object.entries(obj)) {
      sanitized[key] = sanitizeValue(key, value)
    }
    return sanitized
  }
  
  return obj
}

// 判断是否应该输出该级别的日志
function shouldLog(level: LogLevel): boolean {
  const levels: LogLevel[] = ['debug', 'info', 'warn', 'error']
  const currentLevelIndex = levels.indexOf(env.LOG_LEVEL)
  const messageLevelIndex = levels.indexOf(level)
  
  return messageLevelIndex >= currentLevelIndex
}

// 核心日志函数
function log(level: LogLevel, message: string, context?: LogContext) {
  if (!shouldLog(level)) {
    return
  }

  const entry: LogEntry = {
    level,
    message,
    timestamp: new Date().toISOString(),
    stage: 'S0',
  }

  if (context) {
    entry.context = sanitizeObject(context)
  }

  // 在开发环境使用更友好的格式
  if (env.NODE_ENV === 'development') {
    const levelEmoji = {
      debug: '🐛',
      info: 'ℹ️',
      warn: '⚠️',
      error: '❌'
    }
    
    console.log(`${levelEmoji[level]} [${level.toUpperCase()}] ${message}`)
    if (context) {
      console.log('Context:', entry.context)
    }
  } else {
    // 生产环境使用结构化 JSON
    console.log(JSON.stringify(entry))
  }
}

// 导出的日志函数
export const logger = {
  debug: (message: string, context?: LogContext) => log('debug', message, context),
  info: (message: string, context?: LogContext) => log('info', message, context),
  warn: (message: string, context?: LogContext) => log('warn', message, context),
  error: (message: string, context?: LogContext) => log('error', message, context),

  // 特殊用途的日志函数
  request: (method: string, url: string, context?: LogContext) => {
    log('info', `${method} ${url}`, { type: 'request', ...context })
  },

  response: (method: string, url: string, status: number, duration: number, context?: LogContext) => {
    log('info', `${method} ${url} ${status} ${duration}ms`, { type: 'response', status, duration, ...context })
  },

  security: (event: string, context?: LogContext) => {
    log('warn', `Security event: ${event}`, { type: 'security', ...context })
  },

  business: (event: string, context?: LogContext) => {
    log('info', `Business event: ${event}`, { type: 'business', ...context })
  },

  performance: (metric: string, value: number, context?: LogContext) => {
    log('info', `Performance: ${metric} = ${value}`, { type: 'performance', metric, value, ...context })
  },
}

// 请求日志中间件帮助函数
export function createRequestLogger(requestId: string) {
  return {
    debug: (message: string, context?: LogContext) => log('debug', message, { requestId, ...context }),
    info: (message: string, context?: LogContext) => log('info', message, { requestId, ...context }),
    warn: (message: string, context?: LogContext) => log('warn', message, { requestId, ...context }),
    error: (message: string, context?: LogContext) => log('error', message, { requestId, ...context }),
  }
}

// 作业日志帮助函数
export function createJobLogger(jobId: string, userId?: string) {
  return {
    debug: (message: string, context?: LogContext) => log('debug', message, { jobId, userId, ...context }),
    info: (message: string, context?: LogContext) => log('info', message, { jobId, userId, ...context }),
    warn: (message: string, context?: LogContext) => log('warn', message, { jobId, userId, ...context }),
    error: (message: string, context?: LogContext) => log('error', message, { jobId, userId, ...context }),
  }
}

// 导出默认 logger
export default logger
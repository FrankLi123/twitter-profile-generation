/**
 * 错误处理工具
 * 提供统一的错误处理、重试逻辑和用户友好的错误消息
 */

import logger from './logger'

// 错误类型枚举
export enum ErrorCode {
  // 网络和连接错误
  NETWORK_ERROR = 'NETWORK_ERROR',
  TIMEOUT_ERROR = 'TIMEOUT_ERROR',
  CONNECTION_FAILED = 'CONNECTION_FAILED',
  
  // API 相关错误
  INVALID_REQUEST = 'INVALID_REQUEST',
  UNAUTHORIZED = 'UNAUTHORIZED',
  RATE_LIMITED = 'RATE_LIMITED',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  
  // 生成相关错误
  GENERATION_FAILED = 'GENERATION_FAILED',
  INVALID_PROMPT = 'INVALID_PROMPT',
  CONTENT_BLOCKED = 'CONTENT_BLOCKED',
  INSUFFICIENT_CREDITS = 'INSUFFICIENT_CREDITS',
  
  // 系统错误
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  CONFIGURATION_ERROR = 'CONFIGURATION_ERROR',
  UNKNOWN_ERROR = 'UNKNOWN_ERROR'
}

// 应用程序错误类
export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public cause?: Error,
    public retryable: boolean = false,
    public userMessage?: string
  ) {
    super(message)
    this.name = 'AppError'
  }
}

// 重试配置
interface RetryConfig {
  maxAttempts: number
  baseDelay: number // 基础延迟（毫秒）
  maxDelay: number // 最大延迟（毫秒）
  backoffFactor: number // 退避因子
  retryableErrors: ErrorCode[]
}

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxAttempts: 3,
  baseDelay: 1000,
  maxDelay: 30000,
  backoffFactor: 2,
  retryableErrors: [
    ErrorCode.NETWORK_ERROR,
    ErrorCode.TIMEOUT_ERROR,
    ErrorCode.CONNECTION_FAILED,
    ErrorCode.SERVICE_UNAVAILABLE,
    ErrorCode.RATE_LIMITED
  ]
}

/**
 * 带重试的异步操作执行器
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  config: Partial<RetryConfig> = {},
  context: { operationName: string; requestId?: string } = { operationName: 'unknown' }
): Promise<T> {
  const finalConfig = { ...DEFAULT_RETRY_CONFIG, ...config }
  const { operationName, requestId } = context
  
  let lastError: Error | undefined
  
  for (let attempt = 1; attempt <= finalConfig.maxAttempts; attempt++) {
    try {
      logger.debug(`Executing ${operationName}, attempt ${attempt}`, {
        type: 'retry_attempt',
        requestId,
        operationName,
        attempt,
        maxAttempts: finalConfig.maxAttempts
      })
      
      const result = await operation()
      
      if (attempt > 1) {
        logger.info(`${operationName} succeeded after ${attempt} attempts`, {
          type: 'retry_success',
          requestId,
          operationName,
          attempt,
          totalAttempts: attempt
        })
      }
      
      return result
      
    } catch (error) {
      lastError = error as Error
      
      const errorCode = error instanceof AppError ? error.code : ErrorCode.UNKNOWN_ERROR
      const isRetryable = error instanceof AppError ? error.retryable : 
                         finalConfig.retryableErrors.includes(errorCode)
      
      logger.warn(`${operationName} failed on attempt ${attempt}`, {
        type: 'retry_failure',
        requestId,
        operationName,
        attempt,
        maxAttempts: finalConfig.maxAttempts,
        errorCode,
        errorMessage: lastError.message,
        isRetryable,
        willRetry: attempt < finalConfig.maxAttempts && isRetryable
      })
      
      // 如果不可重试或已达到最大尝试次数，抛出错误
      if (!isRetryable || attempt === finalConfig.maxAttempts) {
        break
      }
      
      // 计算延迟时间
      const delay = Math.min(
        finalConfig.baseDelay * Math.pow(finalConfig.backoffFactor, attempt - 1),
        finalConfig.maxDelay
      )
      
      logger.debug(`Waiting ${delay}ms before retry`, {
        type: 'retry_delay',
        requestId,
        operationName,
        attempt,
        delay
      })
      
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
  
  // 所有重试都失败了
  logger.error(`${operationName} failed after all retry attempts`, {
    type: 'retry_exhausted',
    requestId,
    operationName,
    totalAttempts: finalConfig.maxAttempts,
    finalError: lastError?.message
  })
  
  throw lastError || new Error('All retry attempts failed')
}

/**
 * 将未知错误转换为 AppError
 */
export function normalizeError(error: unknown, defaultCode: ErrorCode = ErrorCode.UNKNOWN_ERROR): AppError {
  if (error instanceof AppError) {
    return error
  }
  
  if (error instanceof Error) {
    // 分析错误消息，尝试确定错误类型
    const message = error.message.toLowerCase()
    
    if (message.includes('timeout')) {
      return new AppError(ErrorCode.TIMEOUT_ERROR, error.message, error, true, '请求超时，请重试')
    }
    
    if (message.includes('network') || message.includes('fetch')) {
      return new AppError(ErrorCode.NETWORK_ERROR, error.message, error, true, '网络连接失败，请检查网络后重试')
    }
    
    if (message.includes('rate limit') || message.includes('too many requests')) {
      return new AppError(ErrorCode.RATE_LIMITED, error.message, error, true, '请求过于频繁，请稍后重试')
    }
    
    if (message.includes('unauthorized') || message.includes('auth')) {
      return new AppError(ErrorCode.UNAUTHORIZED, error.message, error, false, '认证失败，请重新登录')
    }
    
    if (message.includes('content') && message.includes('block')) {
      return new AppError(ErrorCode.CONTENT_BLOCKED, error.message, error, false, '内容不符合安全策略，请修改后重试')
    }
    
    return new AppError(defaultCode, error.message, error, false)
  }
  
  // 非 Error 对象
  const message = typeof error === 'string' ? error : 'Unknown error occurred'
  return new AppError(defaultCode, message, undefined, false, '发生未知错误，请重试')
}

/**
 * 获取用户友好的错误消息
 */
export function getUserFriendlyMessage(error: AppError | Error): string {
  if (error instanceof AppError && error.userMessage) {
    return error.userMessage
  }
  
  if (error instanceof AppError) {
    switch (error.code) {
      case ErrorCode.NETWORK_ERROR:
        return '网络连接失败，请检查网络后重试'
      case ErrorCode.TIMEOUT_ERROR:
        return '请求超时，请重试'
      case ErrorCode.SERVICE_UNAVAILABLE:
        return '服务暂时不可用，请稍后重试'
      case ErrorCode.RATE_LIMITED:
        return '请求过于频繁，请稍后重试'
      case ErrorCode.GENERATION_FAILED:
        return '图像生成失败，请重试'
      case ErrorCode.INVALID_PROMPT:
        return '提示词无效，请修改后重试'
      case ErrorCode.CONTENT_BLOCKED:
        return '内容不符合安全策略，请修改后重试'
      case ErrorCode.INSUFFICIENT_CREDITS:
        return '余额不足，请充值后继续'
      case ErrorCode.CONFIGURATION_ERROR:
        return '系统配置错误，请联系管理员'
      default:
        return '发生未知错误，请重试'
    }
  }
  
  return '发生错误，请重试'
}

/**
 * 错误边界处理器
 */
export function handleError(
  error: unknown,
  context: {
    operation: string
    requestId?: string
    userId?: string
  }
): AppError {
  const normalizedError = normalizeError(error)
  
  logger.error('Error handled by error boundary', {
    type: 'error_boundary',
    operation: context.operation,
    requestId: context.requestId,
    userId: context.userId,
    errorCode: normalizedError.code,
    errorMessage: normalizedError.message,
    userMessage: normalizedError.userMessage,
    retryable: normalizedError.retryable
  })
  
  return normalizedError
}

/**
 * 超时包装器
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage = 'Operation timed out'
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new AppError(ErrorCode.TIMEOUT_ERROR, timeoutMessage, undefined, true))
      }, timeoutMs)
    })
  ])
}

/**
 * 断路器模式实现
 */
class CircuitBreaker {
  private failures = 0
  private lastFailureTime = 0
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED'
  
  constructor(
    private threshold: number = 5,
    private timeout: number = 60000 // 1分钟
  ) {}
  
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() - this.lastFailureTime > this.timeout) {
        this.state = 'HALF_OPEN'
      } else {
        throw new AppError(
          ErrorCode.SERVICE_UNAVAILABLE,
          'Circuit breaker is open',
          undefined,
          true,
          '服务暂时不可用，请稍后重试'
        )
      }
    }
    
    try {
      const result = await operation()
      this.onSuccess()
      return result
    } catch (error) {
      this.onFailure()
      throw error
    }
  }
  
  private onSuccess() {
    this.failures = 0
    this.state = 'CLOSED'
  }
  
  private onFailure() {
    this.failures++
    this.lastFailureTime = Date.now()
    
    if (this.failures >= this.threshold) {
      this.state = 'OPEN'
    }
  }
  
  getState() {
    return {
      state: this.state,
      failures: this.failures,
      lastFailureTime: this.lastFailureTime
    }
  }
}

// 导出默认断路器实例
export const defaultCircuitBreaker = new CircuitBreaker()
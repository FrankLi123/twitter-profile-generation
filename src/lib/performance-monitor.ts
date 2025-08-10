/**
 * 性能监控工具
 * 用于监控 API 响应时间、成功率等关键指标
 */

import logger from './logger'

// 性能指标
interface PerformanceMetric {
  operation: string
  duration: number
  success: boolean
  timestamp: number
  metadata?: Record<string, any>
}

// 性能统计
interface PerformanceStats {
  count: number
  successCount: number
  failureCount: number
  successRate: number
  averageDuration: number
  p50: number
  p90: number
  p95: number
  p99: number
  minDuration: number
  maxDuration: number
}

class PerformanceMonitor {
  private metrics: PerformanceMetric[] = []
  private readonly maxMetrics = 1000 // 保留最近1000个指标

  /**
   * 记录性能指标
   */
  record(
    operation: string,
    duration: number,
    success: boolean,
    metadata?: Record<string, any>
  ) {
    const metric: PerformanceMetric = {
      operation,
      duration,
      success,
      timestamp: Date.now(),
      metadata
    }

    this.metrics.push(metric)

    // 保持指标数量在限制内
    if (this.metrics.length > this.maxMetrics) {
      this.metrics.shift()
    }

    // 记录到日志
    logger.performance(operation, duration, {
      success,
      metadata
    })
  }

  /**
   * 获取指定操作的性能统计
   */
  getStats(operation?: string, timeWindowMs?: number): PerformanceStats {
    let filteredMetrics = this.metrics

    // 按操作类型过滤
    if (operation) {
      filteredMetrics = filteredMetrics.filter(m => m.operation === operation)
    }

    // 按时间窗口过滤
    if (timeWindowMs) {
      const cutoffTime = Date.now() - timeWindowMs
      filteredMetrics = filteredMetrics.filter(m => m.timestamp >= cutoffTime)
    }

    if (filteredMetrics.length === 0) {
      return {
        count: 0,
        successCount: 0,
        failureCount: 0,
        successRate: 0,
        averageDuration: 0,
        p50: 0,
        p90: 0,
        p95: 0,
        p99: 0,
        minDuration: 0,
        maxDuration: 0
      }
    }

    const successCount = filteredMetrics.filter(m => m.success).length
    const failureCount = filteredMetrics.length - successCount
    const durations = filteredMetrics.map(m => m.duration).sort((a, b) => a - b)

    return {
      count: filteredMetrics.length,
      successCount,
      failureCount,
      successRate: filteredMetrics.length > 0 ? successCount / filteredMetrics.length : 0,
      averageDuration: durations.reduce((sum, d) => sum + d, 0) / durations.length,
      p50: this.percentile(durations, 50),
      p90: this.percentile(durations, 90),
      p95: this.percentile(durations, 95),
      p99: this.percentile(durations, 99),
      minDuration: durations[0] || 0,
      maxDuration: durations[durations.length - 1] || 0
    }
  }

  /**
   * 计算百分位数
   */
  private percentile(sortedArray: number[], percentile: number): number {
    if (sortedArray.length === 0) return 0
    
    const index = (percentile / 100) * (sortedArray.length - 1)
    const lower = Math.floor(index)
    const upper = Math.ceil(index)
    
    if (lower === upper) {
      return sortedArray[lower]
    }
    
    const weight = index - lower
    return sortedArray[lower] * (1 - weight) + sortedArray[upper] * weight
  }

  /**
   * 获取所有操作的统计信息
   */
  getAllStats(timeWindowMs?: number): Record<string, PerformanceStats> {
    const operations = Array.from(new Set(this.metrics.map(m => m.operation)))
    const stats: Record<string, PerformanceStats> = {}

    for (const operation of operations) {
      stats[operation] = this.getStats(operation, timeWindowMs)
    }

    return stats
  }

  /**
   * 清空所有指标
   */
  clear() {
    this.metrics = []
  }

  /**
   * 获取原始指标数据（用于调试）
   */
  getRawMetrics(operation?: string, limit = 100): PerformanceMetric[] {
    let filteredMetrics = this.metrics

    if (operation) {
      filteredMetrics = filteredMetrics.filter(m => m.operation === operation)
    }

    return filteredMetrics.slice(-limit)
  }
}

// 单例实例
export const performanceMonitor = new PerformanceMonitor()

/**
 * 性能监控装饰器
 */
export function withPerformanceMonitoring<T extends any[], R>(
  operation: string,
  fn: (...args: T) => Promise<R>
): (...args: T) => Promise<R> {
  return async (...args: T): Promise<R> => {
    const startTime = Date.now()
    let success = false
    let error: Error | undefined

    try {
      const result = await fn(...args)
      success = true
      return result
    } catch (err) {
      error = err as Error
      throw err
    } finally {
      const duration = Date.now() - startTime
      performanceMonitor.record(operation, duration, success, {
        error: error?.message,
        args: args.length
      })
    }
  }
}

/**
 * API 端点性能监控中间件
 */
export function createPerformanceMiddleware(operation: string) {
  return function <T extends any[], R>(
    target: any,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) {
    const originalMethod = descriptor.value

    descriptor.value = async function (...args: T): Promise<R> {
      const startTime = Date.now()
      let success = false
      let statusCode: number | undefined

      try {
        const result = await originalMethod.apply(this, args)
        success = true
        
        // 尝试从 NextResponse 中提取状态码
        if (result && typeof result.status === 'number') {
          statusCode = result.status
        }
        
        return result
      } catch (error) {
        throw error
      } finally {
        const duration = Date.now() - startTime
        performanceMonitor.record(operation, duration, success, {
          statusCode,
          method: propertyKey
        })
      }
    }

    return descriptor
  }
}

/**
 * 性能健康检查
 */
export function getPerformanceHealth(): {
  status: 'healthy' | 'degraded' | 'unhealthy'
  message: string
  metrics: {
    generation_p90: number
    generation_success_rate: number
    api_p90: number
    api_success_rate: number
  }
  thresholds: {
    p90_threshold_ms: number
    success_rate_threshold: number
  }
} {
  const thresholds = {
    p90_threshold_ms: 10000, // S1 要求：P90 ≤ 10s
    success_rate_threshold: 0.9 // S1 要求：失败率 < 10%，即成功率 > 90%
  }

  // 获取最近30分钟的统计
  const timeWindow = 30 * 60 * 1000 // 30分钟
  const generationStats = performanceMonitor.getStats('twitter_profile_generation', timeWindow)
  const apiStats = performanceMonitor.getStats('api_generate', timeWindow)

  const metrics = {
    generation_p90: generationStats.p90,
    generation_success_rate: generationStats.successRate,
    api_p90: apiStats.p90,
    api_success_rate: apiStats.successRate
  }

  // 判断健康状态
  let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy'
  let message = 'Performance is within acceptable thresholds'

  const generationP90Issues = generationStats.count > 5 && generationStats.p90 > thresholds.p90_threshold_ms
  const generationSuccessIssues = generationStats.count > 5 && generationStats.successRate < thresholds.success_rate_threshold
  const apiP90Issues = apiStats.count > 5 && apiStats.p90 > thresholds.p90_threshold_ms
  const apiSuccessIssues = apiStats.count > 5 && apiStats.successRate < thresholds.success_rate_threshold

  if (generationP90Issues || apiP90Issues) {
    status = 'degraded'
    message = 'P90 response time exceeds threshold'
  }

  if (generationSuccessIssues || apiSuccessIssues) {
    status = 'unhealthy'
    message = 'Success rate below threshold'
  }

  if ((generationP90Issues || apiP90Issues) && (generationSuccessIssues || apiSuccessIssues)) {
    status = 'unhealthy'
    message = 'Both response time and success rate issues detected'
  }

  return {
    status,
    message,
    metrics,
    thresholds
  }
}

// 导出默认实例
export default performanceMonitor
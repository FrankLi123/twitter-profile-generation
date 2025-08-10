/**
 * QStash 队列监控服务
 * S5 优化：详细的队列性能和健康监控
 */

import logger from './logger'

interface QueueMetrics {
  total_published: number
  total_processed: number
  total_failed: number
  average_queue_delay_ms: number
  average_processing_time_ms: number
  success_rate: number
  retry_rate: number
  current_queue_depth: number
}

interface QueueJobMetrics {
  job_id: string
  published_at: number
  delivered_at?: number
  started_at?: number
  finished_at?: number
  retry_count: number
  queue_delay_ms?: number
  processing_time_ms?: number
  status: 'published' | 'delivered' | 'processing' | 'completed' | 'failed'
}

class QStashMonitor {
  private metrics: Map<string, QueueJobMetrics> = new Map()
  private readonly maxMetricsAge = 24 * 60 * 60 * 1000 // 24小时
  private readonly maxMetricsCount = 1000 // 最多保留1000条记录

  /**
   * 记录任务发布到队列
   */
  recordJobPublished(job_id: string, message_id?: string) {
    const now = Date.now()
    
    this.metrics.set(job_id, {
      job_id,
      published_at: now,
      retry_count: 0,
      status: 'published'
    })

    logger.info('Queue job published recorded', {
      type: 'queue_metrics_published',
      job_id,
      message_id,
      timestamp: now
    })

    this.cleanupOldMetrics()
  }

  /**
   * 记录任务被Webhook接收
   */
  recordJobDelivered(job_id: string, retry_count: number = 0) {
    const now = Date.now()
    const existing = this.metrics.get(job_id)
    
    if (existing) {
      const queue_delay_ms = now - existing.published_at
      
      existing.delivered_at = now
      existing.retry_count = retry_count
      existing.queue_delay_ms = queue_delay_ms
      existing.status = 'delivered'

      logger.info('Queue job delivered recorded', {
        type: 'queue_metrics_delivered',
        job_id,
        queue_delay_ms,
        retry_count,
        timestamp: now
      })
    } else {
      // 没有发布记录，可能是重启后的Webhook
      this.metrics.set(job_id, {
        job_id,
        published_at: now, // 估算
        delivered_at: now,
        retry_count,
        status: 'delivered'
      })

      logger.warn('Queue job delivered without publish record', {
        type: 'queue_metrics_orphaned',
        job_id,
        retry_count
      })
    }
  }

  /**
   * 记录任务开始处理
   */
  recordJobStarted(job_id: string) {
    const now = Date.now()
    const existing = this.metrics.get(job_id)
    
    if (existing) {
      existing.started_at = now
      existing.status = 'processing'

      logger.debug('Queue job processing started', {
        type: 'queue_metrics_started',
        job_id,
        total_delay_ms: existing.delivered_at ? now - existing.delivered_at : undefined
      })
    }
  }

  /**
   * 记录任务完成
   */
  recordJobCompleted(job_id: string, success: boolean) {
    const now = Date.now()
    const existing = this.metrics.get(job_id)
    
    if (existing) {
      existing.finished_at = now
      existing.status = success ? 'completed' : 'failed'
      
      if (existing.started_at) {
        existing.processing_time_ms = now - existing.started_at
      }

      const total_time_ms = now - existing.published_at

      logger.info('Queue job completed recorded', {
        type: 'queue_metrics_completed',
        job_id,
        success,
        processing_time_ms: existing.processing_time_ms,
        queue_delay_ms: existing.queue_delay_ms,
        total_time_ms,
        retry_count: existing.retry_count
      })
    }
  }

  /**
   * 获取队列统计信息
   */
  getQueueMetrics(): QueueMetrics {
    const now = Date.now()
    const recentMetrics = Array.from(this.metrics.values())
      .filter(m => now - m.published_at < this.maxMetricsAge)

    const total_published = recentMetrics.length
    const total_processed = recentMetrics.filter(m => m.status === 'completed').length
    const total_failed = recentMetrics.filter(m => m.status === 'failed').length
    
    const queueDelays = recentMetrics
      .filter(m => m.queue_delay_ms !== undefined)
      .map(m => m.queue_delay_ms!)
    
    const processingTimes = recentMetrics
      .filter(m => m.processing_time_ms !== undefined)
      .map(m => m.processing_time_ms!)

    const retriedJobs = recentMetrics.filter(m => m.retry_count > 0).length

    return {
      total_published,
      total_processed,
      total_failed,
      average_queue_delay_ms: queueDelays.length > 0 
        ? queueDelays.reduce((a, b) => a + b, 0) / queueDelays.length 
        : 0,
      average_processing_time_ms: processingTimes.length > 0
        ? processingTimes.reduce((a, b) => a + b, 0) / processingTimes.length
        : 0,
      success_rate: total_published > 0 ? total_processed / total_published : 0,
      retry_rate: total_published > 0 ? retriedJobs / total_published : 0,
      current_queue_depth: recentMetrics.filter(m => 
        m.status === 'published' || m.status === 'delivered'
      ).length
    }
  }

  /**
   * 获取特定任务的指标
   */
  getJobMetrics(job_id: string): QueueJobMetrics | null {
    return this.metrics.get(job_id) || null
  }

  /**
   * 清理过期的指标
   */
  private cleanupOldMetrics() {
    const now = Date.now()
    const metricsArray = Array.from(this.metrics.entries())
    
    // 按时间排序，删除最旧的
    if (metricsArray.length > this.maxMetricsCount) {
      metricsArray
        .sort(([, a], [, b]) => a.published_at - b.published_at)
        .slice(0, metricsArray.length - this.maxMetricsCount)
        .forEach(([job_id]) => this.metrics.delete(job_id))
    }

    // 删除过期的指标
    for (const [job_id, metrics] of this.metrics.entries()) {
      if (now - metrics.published_at > this.maxMetricsAge) {
        this.metrics.delete(job_id)
      }
    }

    logger.debug('Queue metrics cleanup completed', {
      type: 'queue_metrics_cleanup',
      current_count: this.metrics.size,
      max_age_hours: this.maxMetricsAge / (1000 * 60 * 60)
    })
  }

  /**
   * 记录队列健康状态报告
   */
  reportHealth() {
    const metrics = this.getQueueMetrics()
    
    logger.info('Queue health report', {
      type: 'queue_health_report',
      metrics,
      timestamp: new Date().toISOString()
    })

    return metrics
  }
}

// 单例实例
export const qstashMonitor = new QStashMonitor()

// 定期健康报告 (每5分钟)
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    qstashMonitor.reportHealth()
  }, 5 * 60 * 1000)
}
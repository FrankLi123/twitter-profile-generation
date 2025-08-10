/**
 * Job 内存存储实现
 * S2 阶段：使用内存存储，S3+ 阶段可切换到数据库
 */

import { 
  Job, 
  JobStatus, 
  JobStore, 
  CreateJobRequest, 
  UpdateJobRequest, 
  JobQueryOptions, 
  JobStats 
} from '@/types/job'
import logger from './logger'

// 使用 global 对象来持久化内存存储，防止 Next.js 热重载清空数据
declare global {
  var __jobStoreInstance: Map<string, Job> | undefined
}

class MemoryJobStore implements JobStore {
  private jobs: Map<string, Job>
  private readonly maxJobs = 1000 // 最大保留任务数
  
  constructor() {
    // 在开发模式下使用 global 对象持久化数据
    if (process.env.NODE_ENV === 'development') {
      if (!global.__jobStoreInstance) {
        global.__jobStoreInstance = new Map<string, Job>()
        logger.info('Job store initialized (development mode)', {
          type: 'job_store_init',
          mode: 'global_persistence'
        })
      }
      this.jobs = global.__jobStoreInstance
    } else {
      this.jobs = new Map<string, Job>()
      logger.info('Job store initialized (production mode)', {
        type: 'job_store_init', 
        mode: 'local_instance'
      })
    }
  }
  
  /**
   * 创建新任务
   */
  async create(request: CreateJobRequest): Promise<Job> {
    const id = this.generateJobId()
    const now = Date.now()
    
    const job: Job = {
      id,
      status: JobStatus.CREATED,
      style: request.style,
      palette: request.palette,
      with_photo: request.with_photo || false,
      user_prompt: request.user_prompt,
      additional_keywords: request.additional_keywords,
      user_id: request.user_id,
      created_at: now,
      retry_count: 0,
    }
    
    this.jobs.set(id, job)
    
    // 如果任务数量超过限制，清理最旧的已完成任务
    if (this.jobs.size > this.maxJobs) {
      await this.cleanupExcess()
    }
    
    logger.info('Job created', {
      type: 'job_created',
      job_id: id,
      style: request.style,
      palette: request.palette,
      user_id: request.user_id,
    })
    
    return job
  }
  
  /**
   * 根据 ID 获取任务
   */
  async getById(id: string): Promise<Job | null> {
    const job = this.jobs.get(id)
    return job || null
  }
  
  /**
   * 更新任务
   */
  async update(id: string, updates: UpdateJobRequest): Promise<Job | null> {
    const job = this.jobs.get(id)
    if (!job) {
      return null
    }
    
    // 合并更新
    const updatedJob: Job = {
      ...job,
      ...updates,
    }
    
    this.jobs.set(id, updatedJob)
    
    logger.debug('Job updated', {
      type: 'job_updated',
      job_id: id,
      old_status: job.status,
      new_status: updatedJob.status,
      updates: Object.keys(updates),
    })
    
    return updatedJob
  }
  
  /**
   * 删除任务
   */
  async delete(id: string): Promise<boolean> {
    const existed = this.jobs.has(id)
    this.jobs.delete(id)
    
    if (existed) {
      logger.info('Job deleted', {
        type: 'job_deleted',
        job_id: id,
      })
    }
    
    return existed
  }
  
  /**
   * 查询任务列表
   */
  async list(options: JobQueryOptions = {}): Promise<Job[]> {
    let jobs = Array.from(this.jobs.values())
    
    // 按用户过滤
    if (options.user_id) {
      jobs = jobs.filter(job => job.user_id === options.user_id)
    }
    
    // 按状态过滤
    if (options.status) {
      jobs = jobs.filter(job => job.status === options.status)
    }
    
    // 按创建时间过滤
    if (options.created_after) {
      jobs = jobs.filter(job => job.created_at >= options.created_after!)
    }
    
    // 按创建时间降序排序
    jobs.sort((a, b) => b.created_at - a.created_at)
    
    // 分页
    const offset = options.offset || 0
    const limit = options.limit || 50
    
    return jobs.slice(offset, offset + limit)
  }
  
  /**
   * 获取统计信息
   */
  async getStats(timeWindowMs?: number): Promise<JobStats> {
    const jobs = Array.from(this.jobs.values())
    const cutoffTime = timeWindowMs ? Date.now() - timeWindowMs : 0
    
    // 过滤时间窗口内的任务
    const filteredJobs = timeWindowMs ? 
      jobs.filter(job => job.created_at >= cutoffTime) : 
      jobs
    
    // 统计各状态数量
    const byStatus = {
      [JobStatus.CREATED]: 0,
      [JobStatus.RUNNING]: 0,
      [JobStatus.SUCCEEDED]: 0,
      [JobStatus.FAILED]: 0,
    }
    
    filteredJobs.forEach(job => {
      byStatus[job.status]++
    })
    
    // 计算成功率
    const completedJobs = byStatus[JobStatus.SUCCEEDED] + byStatus[JobStatus.FAILED]
    const successRate = completedJobs > 0 ? byStatus[JobStatus.SUCCEEDED] / completedJobs : 0
    
    // 计算平均执行时间（仅完成的任务）
    const finishedJobs = filteredJobs.filter(job => 
      job.finished_at && job.started_at && 
      (job.status === JobStatus.SUCCEEDED || job.status === JobStatus.FAILED)
    )
    
    const totalDuration = finishedJobs.reduce((sum, job) => 
      sum + (job.finished_at! - job.started_at!), 0
    )
    
    const averageDuration = finishedJobs.length > 0 ? 
      totalDuration / finishedJobs.length : 0
    
    // 最近24小时的任务数
    const twentyFourHoursAgo = Date.now() - (24 * 60 * 60 * 1000)
    const recent24h = jobs.filter(job => job.created_at >= twentyFourHoursAgo).length
    
    return {
      total: filteredJobs.length,
      by_status: byStatus,
      recent_24h: recent24h,
      average_duration_ms: averageDuration,
      success_rate: successRate,
    }
  }
  
  /**
   * 清理旧任务
   */
  async cleanup(olderThanMs: number): Promise<number> {
    const cutoffTime = Date.now() - olderThanMs
    const toDelete: string[] = []
    
    for (const [id, job] of Array.from(this.jobs.entries())) {
      // 只清理已完成且超过时间的任务
      if (job.created_at < cutoffTime && 
          (job.status === JobStatus.SUCCEEDED || job.status === JobStatus.FAILED)) {
        toDelete.push(id)
      }
    }
    
    toDelete.forEach(id => this.jobs.delete(id))
    
    if (toDelete.length > 0) {
      logger.info('Old jobs cleaned up', {
        type: 'job_cleanup',
        deleted_count: toDelete.length,
        cutoff_time: new Date(cutoffTime).toISOString(),
      })
    }
    
    return toDelete.length
  }
  
  /**
   * 清空所有任务
   */
  async clear(): Promise<void> {
    const count = this.jobs.size
    this.jobs.clear()
    
    logger.info('All jobs cleared', {
      type: 'job_clear',
      cleared_count: count,
    })
  }
  
  /**
   * 清理过量任务（保留最新的任务）
   */
  private async cleanupExcess(): Promise<void> {
    const jobs = Array.from(this.jobs.entries())
    
    // 按创建时间排序，保留最新的
    jobs.sort(([, a], [, b]) => b.created_at - a.created_at)
    
    // 删除超出限制的任务
    const toDelete = jobs.slice(this.maxJobs)
    toDelete.forEach(([id]) => this.jobs.delete(id))
    
    if (toDelete.length > 0) {
      logger.info('Excess jobs cleaned up', {
        type: 'job_excess_cleanup',
        deleted_count: toDelete.length,
        remaining: this.jobs.size,
      })
    }
  }
  
  /**
   * 生成任务 ID
   */
  private generateJobId(): string {
    return `job_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
  }
  
  /**
   * 获取存储状态（调试用）
   */
  getStorageInfo(): {
    total_jobs: number
    by_status: Record<JobStatus, number>
    memory_usage_estimate: string
    oldest_job_age_ms: number
    newest_job_age_ms: number
  } {
    const jobs = Array.from(this.jobs.values())
    const now = Date.now()
    
    const byStatus = {
      [JobStatus.CREATED]: 0,
      [JobStatus.RUNNING]: 0,
      [JobStatus.SUCCEEDED]: 0,
      [JobStatus.FAILED]: 0,
    }
    
    jobs.forEach(job => {
      byStatus[job.status]++
    })
    
    const oldestJob = jobs.reduce((oldest, job) => 
      job.created_at < oldest ? job.created_at : oldest, now
    )
    
    const newestJob = jobs.reduce((newest, job) => 
      job.created_at > newest ? job.created_at : newest, 0
    )
    
    // 粗略估算内存使用量
    const avgJobSize = 1024 // 假设每个任务约 1KB
    const memoryEstimate = jobs.length * avgJobSize
    
    return {
      total_jobs: jobs.length,
      by_status: byStatus,
      memory_usage_estimate: `~${(memoryEstimate / 1024).toFixed(1)}KB`,
      oldest_job_age_ms: now - oldestJob,
      newest_job_age_ms: now - newestJob,
    }
  }
}

// 单例实例
export const memoryJobStore = new MemoryJobStore()
export default memoryJobStore
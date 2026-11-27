import { z } from 'zod'
import { platformIds } from './contracts'
import { aiInputLimit, aiModes, aiProtocols } from './ai'
const id = z.string().min(1).max(160)
const platform = z.enum(platformIds)
const label = z.string().trim().min(1).max(40)
const bounds = z.object({ x: z.number().int().min(0).max(20000), y: z.number().int().min(0).max(20000), width: z.number().int().min(1).max(20000), height: z.number().int().min(1).max(20000) }).strict()
const account = (type: string) => z.object({ type: z.literal(type), accountId: id }).strict()
const task = (type: string) => z.object({ type: z.literal(type), taskId: id }).strict()
const course = (type: string) => z.object({ type: z.literal(type), courseId: id }).strict()
export const aiConnectionSchema = z.object({
 baseUrl: z.string().trim().min(1).max(512),
 model: z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u007f]+$/)
}).strict()
export const aiKeySchema = z.string().trim().min(1).max(1024).regex(/^[\x21-\x7e]+$/)
export const aiProtocolSchema = z.enum(aiProtocols)
export const commandSchema = z.union([
 z.object({ type: z.literal('account.add'), platform, label }).strict(),
 z.object({ type: z.literal('account.rename'), accountId: id, label }).strict(),
 ...['account.open','account.check','account.logout','account.delete','courses.refresh'].map(account),
 ...['course.open','course.chapters'].map(course),
 z.object({ type: z.literal('task.add'), courseId: id, chapterIds: z.array(id).max(300) }).strict(),
 ...['queue.start','queue.pause'].map(type => z.object({ type: z.literal(type), platform }).strict()),
 ...['task.pause','task.resume','task.manual-play','task.cancel'].map(task),
 z.object({ type: z.literal('task.reorder'), taskId: id, direction: z.enum(['up','down']) }).strict(),
 z.object({ type: z.literal('view.show'), platform, bounds }).strict(),
 z.object({ type: z.literal('view.hide') }).strict(),
 z.object({ type: z.literal('view.navigate'), platform, action: z.enum(['back','reload','home']) }).strict(),
 z.object({ type: z.literal('view.close'), platform }).strict(),
 z.object({ type: z.literal('view.check'), platform, accountId: id }).strict(),
 z.object({ type: z.literal('settings.update'), settings: z.object({ muteAll: z.boolean().optional(), audiblePlatform: platform.optional(), closeToTray: z.boolean().optional(), reminderEnabled: z.boolean().optional(), reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), breakEnabled: z.boolean().optional(), breakMinutes: z.number().int().min(5).max(180).optional() }).strict() }).strict(),
 ...['notices.read','diagnostics.export','stability.start','stability.stop','data.clear-history','app.quit'].map(type => z.object({ type: z.literal(type) }).strict()),
 aiConnectionSchema.extend({ type: z.literal('ai.settings.save'), protocol: aiProtocolSchema, apiKey: aiKeySchema.optional() }).strict(),
 z.object({ type: z.literal('ai.ask'), protocol: aiProtocolSchema, mode: z.enum(aiModes), text: z.string().trim().min(1).max(aiInputLimit) }).strict(),
 ...['ai.settings.select','ai.settings.clear-key','ai.test'].map(type => z.object({ type: z.literal(type), protocol: aiProtocolSchema }).strict()),
 ...['ai.settings.read','ai.cancel'].map(type => z.object({ type: z.literal(type) }).strict())
])

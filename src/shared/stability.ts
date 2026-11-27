export const stabilityTargetMs = 2 * 60 * 60 * 1000

export interface StabilityStatus {
 phase: 'idle' | 'recording' | 'finishing' | 'saved' | 'failed'
 elapsedMs: number
}

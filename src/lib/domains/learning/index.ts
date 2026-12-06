/**
 * Learning domain exports
 */

export { learningService } from './services/learningService';
export { suggestionEngine } from './services/suggestionEngine';
export { patternCollector } from './services/patternCollector';
export type { ProjectSetup, SettingsItem, SettingsItemKind } from './services/patternCollector';
export { memoryService } from './services/memoryService';
export { getSyncLearnedPatterns, setSyncLearnedPatterns } from './api/learningDataApi';
export type * from './types';
export type { MemoryStats, CleanupStats, CleanupPreview } from './services/memoryService';

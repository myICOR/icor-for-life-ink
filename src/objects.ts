/* ICOR Objects, only through its public api (1.16.2): a note Ink makes for the person (the typed-up note) is made by
 * Objects, in the note type's folder from its template, the same way as New object, when Objects is there. Without
 * it, Ink makes it itself from the schema's folder and template. Pure apart from reaching the api. */

export interface ObjectsApi {
  version?: string;
  createObject?(type: string, opts: { title: string; fields?: Record<string, unknown>; links?: Record<string, string[]>; body?: string }): Promise<string>;
}

export const OBJECTS_ID = 'icor-for-life-objects';

export function objectsApi(app: unknown): ObjectsApi | null {
  const plugins = (app as { plugins?: { plugins?: Record<string, unknown> } } | null)?.plugins?.plugins;
  const api = (plugins?.[OBJECTS_ID] as { api?: unknown } | undefined)?.api;
  if (!api || typeof api !== 'object') return null;
  const out: ObjectsApi = api;
  return out;
}

export function canCreate(api: ObjectsApi | null): boolean {
  return typeof api?.createObject === 'function';
}

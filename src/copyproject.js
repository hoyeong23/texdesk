// A copy of a project on the server: every file as it is saved now, in a new project whose only member is the person copying.

import { Remote, createProject, deleteProject } from './backend.js';
import { getCachedBlob } from './store.js';

const AT_ONCE = 200; // files per revision; the server takes at most 500

/** @returns {Promise<string>} the id of the new project */
export async function copyProject(sourceId, name) {
  const source = new Remote(sourceId);
  const { entries } = await source.snapshot();
  const items = [];
  for (const entry of entries) {
    const bytes = await getCachedBlob(entry.sha) || await source.blob(entry.sha);
    items.push({ path: entry.path, deleted: false, isText: !!entry.text, bytes });
  }
  const id = await createProject(name);
  try {
    const target = new Remote(id);
    let head = '0';
    for (let at = 0; at < items.length; at += AT_ONCE) {
      const result = await target.commit(head, items.slice(at, at + AT_ONCE));
      if (!result.ok) throw new Error('copy');
      head = result.head;
    }
  } catch (error) {
    await deleteProject(id).catch(() => {}); // half a copy, made a moment ago by this function, is of no use to anybody
    throw error;
  }
  return id;
}

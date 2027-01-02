import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Stage on the destination volume so a failed write never truncates the last save.
// Multi-file restores retain the old contents until every rename has succeeded.
export function writeJsonBatch(entries) {
  const staged = [];
  const committed = [];
  try {
    for (const [file, data] of entries) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.' + randomUUID() + '.tmp';
      const item = { file, tmp, backup: null };
      staged.push(item);
      fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' });
      if (entries.length > 1 && fs.existsSync(file)) {
        // Reserve the rollback copy now. When the disk is full we can still rename it.
        item.backup = tmp + '.bak';
        fs.copyFileSync(file, item.backup, fs.constants.COPYFILE_EXCL);
      }
    }
    for (const item of staged) {
      fs.renameSync(item.tmp, item.file);
      committed.push(item);
    }
  } catch (error) {
    const failures = [error];
    for (const item of committed.reverse()) {
      try {
        if (item.backup) fs.renameSync(item.backup, item.file);
        else fs.unlinkSync(item.file);
      } catch (rollbackError) {
        failures.push(rollbackError);
      }
      // If rollback itself failed, retain the recovery copy for manual repair.
      item.backup = null;
    }
    if (failures.length > 1) throw new AggregateError(failures, '保存失败，部分文件未能回滚');
    throw error;
  } finally {
    for (const { tmp, backup } of staged) {
      if (backup) { try { fs.unlinkSync(backup); } catch {} }
      if (committed.length !== staged.length) { try { fs.unlinkSync(tmp); } catch {} }
    }
  }
}

export function writeJsonAtomic(file, data) {
  writeJsonBatch([[file, data]]);
}

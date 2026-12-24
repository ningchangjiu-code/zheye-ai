import { Suspense, useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { fileVersionApi } from '../../../lib/apiModules/fileApi';
import { sha256Hex } from '../../../lib/sha256';
import type { FileEditUndoTarget, VersionComparison } from '../../../types';
import { CHAT_CARD_INLINE_ACTION } from '../../chatCardStyles';
import { DiffViewer } from '../../DiffViewer';
import { Modal } from '../../ui/Modal';

interface EditProps {
  target: FileEditUndoTarget;
  title: string;
}

// History writes can fail independently of the text save. In that case the next
// version number may belong to a later edit, even one made by the same agent.
async function loadComparison(fileId: string, before: number, expectedHash: string) {
  const after = before + 1;
  const [snapshot, comparison] = await Promise.all([
    fileVersionApi.getVersionContent(fileId, after),
    fileVersionApi.compare(fileId, before, after),
  ]);
  if (snapshot.file_id !== fileId || snapshot.version_number !== after ||
      comparison.file_id !== fileId || comparison.version1.number !== before ||
      comparison.version2.number !== after || comparison.version2.change_source !== 'ai') {
    return null;
  }
  const hash = await sha256Hex(new TextEncoder().encode(snapshot.content).buffer);
  return hash === expectedHash.toLowerCase() ? comparison : null;
}

function EditDiff({ fileId, before, hash }: { fileId: string; before: number; hash: string }) {
  const { t } = useTranslation('versions');
  const [comparison, setComparison] = useState<VersionComparison | null>(null);
  const [error, setError] = useState<'snapshotUnavailable' | 'compareFailed'>();

  useEffect(() => {
    let active = true;
    loadComparison(fileId, before, hash).then(result => {
      if (!active) return;
      if (result) setComparison(result);
      else setError('snapshotUnavailable');
    }).catch((err: unknown) => {
      if (!active) return;
      const missing = err instanceof Error && 'status' in err && err.status === 404;
      setError(missing ? 'snapshotUnavailable' : 'compareFailed');
    });
    return () => { active = false; };
  }, [fileId, before, hash]);

  if (error) return <p role="alert" className="p-6 text-center text-sm">{t(error)}</p>;
  if (!comparison) return <p role="status" className="p-6 text-center text-sm">{t('comparing')}</p>;
  return <DiffViewer comparison={comparison} defaultViewMode="split" changesOnly />;
}

export function CompareEdit({ target, title }: EditProps) {
  const { t, ready } = useTranslation('versions', { useSuspense: false });
  const [open, setOpen] = useState(false);
  const { fileId, beforeVersionNumber: before, expectedAfterContentSha256: hash } = target;
  if (!hash || ready === false) return null;

  return (
    <>
      <button
        type="button"
        className={CHAT_CARD_INLINE_ACTION}
        onClick={event => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <GitCompare size={14} />
        {t('viewChanges')}
      </button>
      {open && (
        <Modal
          open
          onClose={() => setOpen(false)}
          title={title || t('viewChanges')}
          size="full"
          className="sm:!max-w-[1120px] h-[min(85vh,840px)] overflow-hidden"
          bodyClassName="p-0 flex flex-col overflow-hidden"
        >
          <Suspense fallback={<p role="status" className="p-6 text-center text-sm">{t('comparing')}</p>}>
            <EditDiff key={`${fileId}:${before}:${hash}`} fileId={fileId} before={before} hash={hash} />
          </Suspense>
        </Modal>
      )}
    </>
  );
}

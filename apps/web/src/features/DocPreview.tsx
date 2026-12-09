/** CMP-042 DocumentPreview: sandboxed iframe with the same HTML template used for the PDF. */
import { useQuery } from '@tanstack/react-query';
import { Maximize2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Button, Skeleton } from '../ui';

export function DocPreview({
  type,
  id,
  version,
  responsiveScale = false,
}: {
  type: 'quote' | 'order' | 'invoice' | 'receipt' | 'credit_note';
  id: string;
  version?: number;
  responsiveScale?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(794);
  const [docHeight, setDocHeight] = useState<number>(1123);
  const [fullScreen, setFullScreen] = useState(false);

  const q = useQuery({
    queryKey: ['preview', type, id, version],
    queryFn: async () => {
      const r = await api<Response>(`/documents/${type}/${id}/preview`, { raw: true });
      return r.text();
    },
  });

  useEffect(() => {
    if (!responsiveScale) return;
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [responsiveScale, q.data]);

  const measureHeight = () => {
    try {
      const doc = iframeRef.current?.contentDocument;
      const h = doc?.documentElement?.scrollHeight || doc?.body?.scrollHeight;
      if (h && h > 200) setDocHeight(h);
    } catch {
      // fallback to default A4 height
    }
  };

  if (q.isLoading) return <Skeleton rows={8} />;

  if (!responsiveScale) {
    return <iframe title="Document preview" className="doc-frame" sandbox="" srcDoc={q.data ?? ''} />;
  }

  const A4_WIDTH = 794;
  const scale = containerWidth < A4_WIDTH ? containerWidth / A4_WIDTH : 1;

  return (
    <div className="space-y-2">
      <div className="flex justify-end md:hidden">
        <Button size="sm" variant="secondary" onClick={() => setFullScreen(true)} className="min-h-[44px] gap-1.5 text-xs">
          <Maximize2 size={14} />
          <span>View full size</span>
        </Button>
      </div>
      <div
        ref={wrapRef}
        className="w-full overflow-hidden rounded-2xl border border-[#DCE7D9] bg-white"
        style={{ height: Math.ceil(docHeight * scale) }}
      >
        <iframe
          ref={iframeRef}
          title="Document preview"
          sandbox="allow-same-origin"
          srcDoc={q.data ?? ''}
          onLoad={measureHeight}
          style={{
            width: A4_WIDTH,
            height: docHeight,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            border: 0,
            display: 'block',
          }}
        />
      </div>

      {fullScreen && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-white"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <div className="flex items-center justify-between border-b border-[#DCE7D9] px-4 py-2.5 bg-white">
            <span className="text-sm font-bold text-[#202820]">Receipt Full Size (Pinch to zoom)</span>
            <Button size="sm" variant="secondary" onClick={() => setFullScreen(false)} className="min-h-[44px] gap-1">
              <X size={16} />
              <span>Close</span>
            </Button>
          </div>
          <div className="flex-1 overflow-auto bg-slate-100 p-2" style={{ touchAction: 'pan-x pan-y pinch-zoom' }}>
            <iframe
              title="Document preview full size"
              sandbox="allow-same-origin"
              srcDoc={q.data ?? ''}
              style={{ width: A4_WIDTH, height: docHeight, border: 0, background: '#fff' }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

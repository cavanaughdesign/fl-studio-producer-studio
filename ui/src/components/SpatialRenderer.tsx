import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Headphones,
  Link2,
  Orbit,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Unlink2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LiveSpatialAudioEngine } from '../audio/spatialAudioEngine';
import type { ThemeMode } from '../hooks/useStudioHost';
import type {
  BinauralRenderMode,
  FullStudioState,
  SpatialMonitorLayout,
  SpatialNodeData,
  SpatialPayloadData,
  SpatialSessionData,
} from '../types';

interface Props {
  state: FullStudioState;
  theme: ThemeMode;
  onAction: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type CameraView = '3d' | 'top' | 'front' | 'side';

interface ProjectedPoint {
  sx: number;
  sy: number;
  depth: number;
  scale: number;
}

const BINAURAL_MODES: BinauralRenderMode[] = ['off', 'near', 'mid', 'far'];
const LAYOUT_LIST: SpatialMonitorLayout[] = ['9.1.6', '7.1.4', '5.1.4', '5.1', '2.0', 'binaural'];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function projectPoint(
  x: number,
  y: number,
  z: number,
  view: CameraView,
  yawRad: number,
  pitchRad: number,
  width: number,
  height: number
): ProjectedPoint {
  const cx = width * 0.5;
  const cy = height * 0.52;
  const roomScale = Math.min(width, height) * 0.36;

  if (view === 'top') {
    return {
      sx: cx + x * roomScale * 1.12,
      sy: cy - y * roomScale * 1.04,
      depth: z,
      scale: 1,
    };
  }
  if (view === 'front') {
    return {
      sx: cx + x * roomScale * 1.12,
      sy: cy + roomScale * 0.55 - z * roomScale * 1.25,
      depth: -y,
      scale: 1,
    };
  }
  if (view === 'side') {
    return {
      sx: cx + y * roomScale * 1.12,
      sy: cy + roomScale * 0.55 - z * roomScale * 1.25,
      depth: x,
      scale: 1,
    };
  }

  // 3D Orbit Perspective Projection (center Z at 0.45)
  const rx = x;
  const ry = z - 0.42;
  const rz = -y;

  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const x1 = rx * cosY - rz * sinY;
  const z1 = rx * sinY + rz * cosY;

  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const y2 = ry * cosP - z1 * sinP;
  const z2 = ry * sinP + z1 * cosP;

  const camDist = 4.2;
  const perspective = camDist / Math.max(1.2, camDist + z2);
  return {
    sx: cx + x1 * roomScale * 1.28 * perspective,
    sy: cy - y2 * roomScale * 1.28 * perspective,
    depth: z2,
    scale: perspective,
  };
}

export const SpatialRenderer: React.FC<Props> = ({
  state,
  theme,
  onAction,
  onRefresh,
  onNotify,
}) => {
  const serverSpatial = state.spatial;
  const [localSession, setLocalSession] = useState<SpatialSessionData | null>(serverSpatial?.session ?? null);
  const [speakerMeters, setSpeakerMeters] = useState(serverSpatial?.speaker_meters ?? []);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(serverSpatial?.session.nodes[0]?.id ?? null);
  const [cameraView, setCameraView] = useState<CameraView>('3d');
  const [camYaw, setCamYaw] = useState(-0.52);
  const [camPitch, setCamPitch] = useState(0.42);
  const [presetId, setPresetId] = useState('immersive_club');
  const [bindTarget, setBindTarget] = useState('');
  const [stemDir, setStemDir] = useState(serverSpatial?.session.stem_dir ?? '');
  const [auditioning, setAuditioning] = useState(false);
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const [lastExportMsg, setLastExportMsg] = useState<string | null>(null);
  const [masterMeters, setMasterMeters] = useState({ leftDb: -60, rightDb: -60, leftLin: 0, rightLin: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<LiveSpatialAudioEngine | null>(null);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawFrameRef = useRef<(() => void) | null>(null);
  const auditioningRef = useRef(false);
  const dragRef = useRef<
    | { kind: 'orbit'; startX: number; startY: number; startYaw: number; startPitch: number }
    | { kind: 'node'; nodeId: string; startX: number; startY: number; origX: number; origY: number; origZ: number }
    | null
  >(null);

  const sessionRef = useRef<SpatialSessionData | null>(localSession);
  const metersRef = useRef(serverSpatial?.speaker_meters ?? []);
  const selectedIdRef = useRef(selectedNodeId);
  const viewRef = useRef(cameraView);
  const camRef = useRef({ yaw: camYaw, pitch: camPitch });
  const themeRef = useRef(theme);

  // Sync local session when backend payload updates (unless actively dragging)
  useEffect(() => {
    if (!serverSpatial) return;
    if (!dragRef.current) {
      setLocalSession(serverSpatial.session);
      setSpeakerMeters(serverSpatial.speaker_meters);
      if (!selectedNodeId && serverSpatial.session.nodes[0]) {
        setSelectedNodeId(serverSpatial.session.nodes[0].id);
      }
      if (serverSpatial.session.stem_dir && !stemDir) {
        setStemDir(serverSpatial.session.stem_dir);
      }
    }
    metersRef.current = serverSpatial.speaker_meters;
  }, [serverSpatial, selectedNodeId, stemDir]);

  useEffect(() => {
    sessionRef.current = localSession;
    if (localSession && audioRef.current?.isPlaying) {
      audioRef.current.updateSession(localSession);
    }
    drawFrameRef.current?.();
  }, [localSession]);

  useEffect(() => { selectedIdRef.current = selectedNodeId; drawFrameRef.current?.(); }, [selectedNodeId]);
  useEffect(() => { viewRef.current = cameraView; drawFrameRef.current?.(); }, [cameraView]);
  useEffect(() => { camRef.current = { yaw: camYaw, pitch: camPitch }; drawFrameRef.current?.(); }, [camYaw, camPitch]);
  useEffect(() => { themeRef.current = theme; drawFrameRef.current?.(); }, [theme]);
  useEffect(() => { metersRef.current = speakerMeters; drawFrameRef.current?.(); }, [speakerMeters]);
  useEffect(() => { auditioningRef.current = auditioning; }, [auditioning]);

  useEffect(() => {
    return () => {
      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const selectedNode: SpatialNodeData | null = useMemo(() => {
    if (!localSession) return null;
    return localSession.nodes.find((n) => n.id === selectedNodeId) ?? localSession.nodes[0] ?? null;
  }, [localSession, selectedNodeId]);

  useEffect(() => {
    if (selectedNode?.vst_binding?.target_key) {
      setBindTarget(selectedNode.vst_binding.target_key);
    } else if (serverSpatial?.detected_vsts[0]?.target_key) {
      setBindTarget(serverSpatial.detected_vsts[0].target_key);
    }
  }, [selectedNode?.id, selectedNode?.vst_binding?.target_key, serverSpatial?.detected_vsts]);

  const applyLocalNodePatch = useCallback((nodeId: string, patch: Partial<SpatialNodeData>) => {
    setLocalSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      };
    });
  }, []);

  const persistNodePatch = useCallback(
    async (nodeId: string, patch: Record<string, unknown>) => {
      applyLocalNodePatch(nodeId, patch as Partial<SpatialNodeData>);
      try {
        const res = (await onAction('spatial_update_node', { node_id: nodeId, ...patch })) as SpatialPayloadData;
        if (res.session) {
          setLocalSession(res.session);
          if (res.speaker_meters) {
            setSpeakerMeters(res.speaker_meters);
            metersRef.current = res.speaker_meters;
          }
        }
      } catch (err) {
        onNotify(`Spatial update error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [applyLocalNodePatch, onAction, onNotify]
  );

  const persistMonitoring = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        const res = (await onAction('spatial_set_monitoring', patch)) as SpatialPayloadData;
        if (res.session) {
          setLocalSession(res.session);
          if (res.speaker_meters) {
            setSpeakerMeters(res.speaker_meters);
            metersRef.current = res.speaker_meters;
          }
        }
      } catch (err) {
        onNotify(`Monitoring error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [onAction, onNotify]
  );

  // Live Web Audio HRTF auditioning toggle
  const handleToggleAudition = async () => {
    if (!localSession) return;
    try {
      if (!audioRef.current) {
        audioRef.current = new LiveSpatialAudioEngine();
      }
      if (auditioning) {
        audioRef.current.stop();
        setAuditioning(false);
        setMasterMeters({ leftDb: -60, rightDb: -60, leftLin: 0, rightLin: 0 });
        drawFrameRef.current?.();
        return;
      }

      // Load any matched WAV stems before starting playback
      const stemNodes = localSession.nodes.filter((n) => Boolean(n.stem_path));
      for (const sn of stemNodes) {
        try {
          const res = (await onAction('spatial_get_stem_audio', { node_id: sn.id })) as { data_url?: string | null };
          if (res.data_url) {
            await audioRef.current.loadStemDataUrl(sn.id, res.data_url);
          }
        } catch {
          // Fallback smoothly to built-in synth stem
        }
      }

      await audioRef.current.start(localSession, state.project.transport.tempo);
      setAuditioning(true);
      onNotify(
        stemNodes.length > 0
          ? `Auditioning 3D HRTF mix with ${stemNodes.length} imported WAV stem(s).`
          : 'Auditioning live 48 kHz HRTF binaural preview (use headphones!).'
      );
    } catch (err) {
      audioRef.current?.stop();
      setAuditioning(false);
      setMasterMeters({ leftDb: -60, rightDb: -60, leftLin: 0, rightLin: 0 });
      onNotify(`HRTF audio start failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // High-DPI 3D Room View Render Function (idle-throttled rAF during auditioning only)
  useEffect(() => {
    let rafId = 0;
    let tick = 0;
    let disposed = false;

    const renderOnce = () => {
      const canvas = canvasRef.current;
      const session = sessionRef.current;
      if (canvas && session) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(300, Math.round(rect.width));
        const h = Math.max(260, Math.round(rect.height));
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const isLight = themeRef.current === 'light';
          const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 30, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
          if (isLight) {
            bgGrad.addColorStop(0, '#ffffff');
            bgGrad.addColorStop(1, '#e2e8f0');
          } else {
            bgGrad.addColorStop(0, '#171c29');
            bgGrad.addColorStop(1, '#0b0e16');
          }
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, w, h);

          const view = viewRef.current;
          const { yaw, pitch } = camRef.current;
          const proj = (x: number, y: number, z: number) => projectPoint(x, y, z, view, yaw, pitch, w, h);

          // Subtle floor grid lines
          ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.1)';
          ctx.lineWidth = 1;
          for (let g = -1; g <= 1; g += 0.5) {
            const p1 = proj(g, -1, 0);
            const p2 = proj(g, 1, 0);
            ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
            const q1 = proj(-1, g, 0);
            const q2 = proj(1, g, 0);
            ctx.beginPath(); ctx.moveTo(q1.sx, q1.sy); ctx.lineTo(q2.sx, q2.sy); ctx.stroke();
          }

          // Room wireframe cube
          const corners = [
            [-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0],
            [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
          ] as Array<[number, number, number]>;
          const edges = [
            [0, 1], [1, 2], [2, 3], [3, 0],
            [4, 5], [5, 6], [6, 7], [7, 4],
            [0, 4], [1, 5], [2, 6], [3, 7],
          ] as Array<[number, number]>;
          ctx.strokeStyle = isLight ? 'rgba(51, 65, 85, 0.32)' : 'rgba(148, 163, 184, 0.28)';
          ctx.lineWidth = 1.25;
          for (const [a, b] of edges) {
            const ca = corners[a];
            const cb = corners[b];
            const pa = proj(ca[0], ca[1], ca[2]);
            const pb = proj(cb[0], cb[1], cb[2]);
            ctx.beginPath(); ctx.moveTo(pa.sx, pa.sy); ctx.lineTo(pb.sx, pb.sy); ctx.stroke();
          }

          // Front screen/stage accent bar
          const fL = proj(-0.85, 1, 0.04);
          const fR = proj(0.85, 1, 0.04);
          ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.65)' : 'rgba(56, 189, 248, 0.72)';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(fL.sx, fL.sy); ctx.lineTo(fR.sx, fR.sy); ctx.stroke();
          const fMid = proj(0, 1.07, 0.02);
          ctx.fillStyle = isLight ? '#0369a1' : '#7dd3fc';
          ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('FRONT / STAGE', fMid.sx, fMid.sy);

          // Central listening sweet-spot head icon rotated by head_yaw_deg
          const head = proj(0, 0, 0.22);
          ctx.save();
          ctx.translate(head.sx, head.sy);
          const headAngle = view === 'top' ? (session.head_yaw_deg * Math.PI) / 180 : 0;
          ctx.rotate(headAngle);
          ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(226, 232, 240, 0.16)';
          ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.5)' : 'rgba(226, 232, 240, 0.55)';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(0, 0, 9 * head.scale, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          // Nose direction marker
          ctx.beginPath(); ctx.moveTo(0, -13 * head.scale); ctx.lineTo(-4 * head.scale, -7 * head.scale); ctx.lineTo(4 * head.scale, -7 * head.scale); ctx.closePath();
          ctx.fillStyle = isLight ? '#0284c7' : '#38bdf8';
          ctx.fill();
          ctx.restore();

          // Speaker nodes pulsing with active meter level
          const meters = metersRef.current;
          for (const sp of meters) {
            const p = proj(sp.x, sp.y, sp.z);
            const activeColor =
              sp.layer === 'height'
                ? '#38bdf8'
                : sp.layer === 'lfe'
                  ? '#a855f7'
                  : sp.layer === 'ear'
                    ? '#f59e0b'
                    : '#22c55e';
            const r = (4.5 + sp.level * 5.5) * p.scale;
            if (!sp.muted && sp.level > 0.08) {
              ctx.fillStyle = `${activeColor}33`;
              ctx.beginPath(); ctx.arc(p.sx, p.sy, r * 1.9, 0, Math.PI * 2); ctx.fill();
            }
            ctx.fillStyle = sp.muted ? (isLight ? '#cbd5e1' : '#334155') : activeColor;
            ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.4)';
            ctx.lineWidth = 1;
            ctx.fillRect(p.sx - r * 0.75, p.sy - r * 0.75, r * 1.5, r * 1.5);
            ctx.strokeRect(p.sx - r * 0.75, p.sy - r * 0.75, r * 1.5, r * 1.5);
            ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
            ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(sp.label, p.sx, p.sy - r - 3);
          }

          // Depth-sort Beds & Objects back-to-front
          const sortedNodes = [...session.nodes]
            .map((node) => ({ node, pt: proj(node.x, node.y, node.z), floor: proj(node.x, node.y, 0) }))
            .sort((a, b) => b.pt.depth - a.pt.depth);

          for (const { node, pt, floor } of sortedNodes) {
            const isSelected = node.id === selectedIdRef.current;
            const pulse = audioRef.current?.isPlaying ? Math.sin(tick * 0.09 + node.channel_number) * 0.08 : 0;
            const baseRadius = (node.kind === 'bed_712' ? 9 : 11) * pt.scale * (1 + pulse);
            const haloRadius = baseRadius + node.size * 26 * pt.scale;

            // Vertical floor drop-line for height perception
            if (node.z > 0.03) {
              ctx.save();
              ctx.setLineDash([3, 3]);
              ctx.strokeStyle = isSelected ? node.color : isLight ? 'rgba(15, 23, 42, 0.25)' : 'rgba(226, 232, 240, 0.22)';
              ctx.lineWidth = isSelected ? 1.6 : 1;
              ctx.beginPath(); ctx.moveTo(pt.sx, pt.sy); ctx.lineTo(floor.sx, floor.sy); ctx.stroke();
              ctx.setLineDash([]);
              ctx.fillStyle = `${node.color}55`;
              ctx.beginPath(); ctx.ellipse(floor.sx, floor.sy, 5 * pt.scale, 2.8 * pt.scale, 0, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }

            // Diffuse size halo
            ctx.fillStyle = node.muted ? 'rgba(100,116,139,0.12)' : `${node.color}${isSelected ? '3d' : '22'}`;
            ctx.beginPath(); ctx.arc(pt.sx, pt.sy, haloRadius, 0, Math.PI * 2); ctx.fill();

            // Core object / bed sphere
            ctx.fillStyle = node.muted ? '#64748b' : node.color;
            ctx.strokeStyle = isSelected ? (isLight ? '#0f172a' : '#ffffff') : 'rgba(255,255,255,0.45)';
            ctx.lineWidth = isSelected ? 2.6 : 1.2;
            ctx.beginPath();
            if (node.kind === 'bed_712') {
              const s = baseRadius * 1.1;
              ctx.moveTo(pt.sx, pt.sy - s);
              ctx.lineTo(pt.sx + s, pt.sy);
              ctx.lineTo(pt.sx, pt.sy + s);
              ctx.lineTo(pt.sx - s, pt.sy);
              ctx.closePath();
            } else {
              ctx.arc(pt.sx, pt.sy, baseRadius, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.stroke();

            // Channel number inside orb
            ctx.fillStyle = '#ffffff';
            ctx.font = `700 ${Math.max(8, Math.round(9 * pt.scale))}px ui-monospace, SFMono-Regular, monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(node.channel_number), pt.sx, pt.sy + 0.5);

            // Label pill below orb
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = isSelected ? (isLight ? '#0f172a' : '#ffffff') : isLight ? '#334155' : '#e2e8f0';
            ctx.font = isSelected ? '700 10.5px sans-serif' : '500 9.5px sans-serif';
            ctx.fillText(node.name, pt.sx, pt.sy + baseRadius + 12);
          }

          // Subtle HUD hint inside canvas
          ctx.textAlign = 'left';
          ctx.fillStyle = isLight ? 'rgba(51,65,85,0.75)' : 'rgba(148,163,184,0.8)';
          ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
          ctx.fillText(
            view === '3d'
              ? 'Drag orb: X/Y · Shift+Drag or Wheel: Z height · Drag bg: Orbit'
              : `View: ${view.toUpperCase()} · Drag any bed/object to position`,
            12,
            h - 10
          );
        }
      }

      if (audioRef.current?.isPlaying && tick % 4 === 0) {
        setMasterMeters(audioRef.current.getMasterMeterDb());
      }
      tick += 1;
    };

    drawFrameRef.current = renderOnce;
    renderOnce();

    const loop = () => {
      if (disposed || document.hidden || !auditioningRef.current) {
        rafId = 0;
        return;
      }
      renderOnce();
      rafId = requestAnimationFrame(loop);
    };

    if (auditioning && !document.hidden) {
      rafId = requestAnimationFrame(loop);
    }

    const onVisibility = () => {
      if (!document.hidden && auditioningRef.current && !rafId) {
        rafId = requestAnimationFrame(loop);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [auditioning]);

  // Native non-passive wheel listener with 120ms debounced persistence
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      const selId = selectedIdRef.current;
      const curSession = sessionRef.current;
      if (!selId || !curSession) return;
      const node = curSession.nodes.find((n) => n.id === selId);
      if (!node) return;
      e.preventDefault();
      const nextZ = Number(clamp(node.z - e.deltaY * 0.0012, 0, 1).toFixed(3));
      applyLocalNodePatch(selId, { z: nextZ });
      if (wheelTimerRef.current) clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = setTimeout(() => {
        void persistNodePatch(selId, { z: nextZ });
      }, 120);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [applyLocalNodePatch, persistNodePatch]);

  // Pointer interaction: hit-test orbs or orbit camera
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const session = sessionRef.current;
    if (!canvas || !session) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Hit-test closest object/bed
    let hit: SpatialNodeData | null = null;
    let bestDist = 24;
    for (const node of session.nodes) {
      const pt = projectPoint(node.x, node.y, node.z, viewRef.current, camYaw, camPitch, rect.width, rect.height);
      const d = Math.hypot(mx - pt.sx, my - pt.sy);
      if (d < bestDist) {
        bestDist = d;
        hit = node;
      }
    }

    canvas.setPointerCapture(e.pointerId);
    if (hit) {
      setSelectedNodeId(hit.id);
      dragRef.current = {
        kind: 'node',
        nodeId: hit.id,
        startX: mx,
        startY: my,
        origX: hit.x,
        origY: hit.y,
        origZ: hit.z,
      };
    } else if (cameraView === '3d') {
      dragRef.current = {
        kind: 'orbit',
        startX: mx,
        startY: my,
        startYaw: camYaw,
        startPitch: camPitch,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const dx = mx - drag.startX;
    const dy = my - drag.startY;
    const scale = Math.min(rect.width, rect.height) * 0.36;

    if (drag.kind === 'orbit') {
      setCamYaw(drag.startYaw + dx * 0.008);
      setCamPitch(clamp(drag.startPitch + dy * 0.007, -0.35, 1.38));
      return;
    }

    if (cameraView === 'top') {
      applyLocalNodePatch(drag.nodeId, {
        x: clamp(drag.origX + dx / (scale * 1.12), -1, 1),
        y: clamp(drag.origY - dy / (scale * 1.04), -1, 1),
      });
    } else if (cameraView === 'front') {
      applyLocalNodePatch(drag.nodeId, {
        x: clamp(drag.origX + dx / (scale * 1.12), -1, 1),
        z: clamp(drag.origZ - dy / (scale * 1.25), 0, 1),
      });
    } else if (cameraView === 'side') {
      applyLocalNodePatch(drag.nodeId, {
        y: clamp(drag.origY + dx / (scale * 1.12), -1, 1),
        z: clamp(drag.origZ - dy / (scale * 1.25), 0, 1),
      });
    } else if (e.shiftKey) {
      applyLocalNodePatch(drag.nodeId, {
        z: clamp(drag.origZ - dy / (scale * 1.1), 0, 1),
      });
    } else {
      const cosY = Math.cos(camYaw);
      const sinY = Math.sin(camYaw);
      const worldDx = (dx * cosY - dy * sinY) / (scale * 1.2);
      const worldDy = -(dx * sinY + dy * cosY) / (scale * 1.2);
      applyLocalNodePatch(drag.nodeId, {
        x: clamp(drag.origX + worldDx, -1, 1),
        y: clamp(drag.origY + worldDy, -1, 1),
      });
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (drag?.kind === 'node' && sessionRef.current) {
      const updated = sessionRef.current.nodes.find((n) => n.id === drag.nodeId);
      if (updated) {
        await persistNodePatch(updated.id, { x: updated.x, y: updated.y, z: updated.z });
      }
    }
  };

  const handleExport = async (format: 'adm_bwf' | 'binaural' | '2.0' | '7.1.4') => {
    setBusyExport(format);
    try {
      const res = (await onAction('spatial_render_export', { format, duration_sec: 2.0 })) as {
        result: {
          format: string;
          path: string;
          channels: number;
          loudness: { integrated_lkfs: number; true_peak_dbtp: number; compliant: boolean };
          used_real_stems: boolean;
        };
        spatial: SpatialPayloadData;
      };
      if (res.spatial?.session) {
        setLocalSession(res.spatial.session);
        setSpeakerMeters(res.spatial.speaker_meters);
        metersRef.current = res.spatial.speaker_meters;
      }
      const msg = `${format.toUpperCase()} exported (${res.result.channels}ch, 48kHz/24-bit, ${res.result.loudness.integrated_lkfs} LKFS, ${res.result.loudness.true_peak_dbtp} dBTP, ${res.result.used_real_stems ? 'real stems' : 'preview stems'}) -> ${res.result.path}`;
      setLastExportMsg(msg);
      onNotify(`Exported ${format.toUpperCase()} (${res.result.loudness.integrated_lkfs} LKFS).`);
    } catch (err) {
      onNotify(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyExport(null);
    }
  };

  if (!localSession || !serverSpatial) {
    return <div className="card muted">Initializing Spatial Renderer session...</div>;
  }

  const speakers = speakerMeters;
  const vstCount = localSession.nodes.filter((n) => n.sync_mode === 'vst3_panner').length;
  const stemCount = localSession.nodes.filter((n) => Boolean(n.stem_path)).length;
  const loudness = localSession.last_loudness;

  return (
    <div className="stack">
      {/* Top Renderer Control Strip */}
      <div className="card stack" style={{ gap: 8 }}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div className="row">
            <span className="card-title"><Orbit size={15} color="var(--cyan)" /> Spatial Renderer</span>
            <span className="badge cyan" title="FL Studio bridge sync tier">
              {vstCount} VST3 · {localSession.nodes.length} Ch · {stemCount} Stems
            </span>
            <span className="badge" title="Target Dolby Atmos Music specification">
              48 kHz / 24-bit
            </span>
          </div>

          <div className="row">
            <button
              className={auditioning ? 'danger' : 'primary'}
              onClick={() => void handleToggleAudition()}
            >
              {auditioning ? <Square size={12} /> : <Play size={12} />}
              <Headphones size={12} /> {auditioning ? 'Stop HRTF' : 'Audition 3D (HRTF)'}
            </button>
            <div className="spatial-lr-pill mono tiny" title="Live Web Audio HRTF master output">
              <span>L {masterMeters.leftDb.toFixed(0)}</span>
              <span>R {masterMeters.rightDb.toFixed(0)} dB</span>
            </div>
            <button
              className={localSession.dim_enabled ? 'active' : ''}
              onClick={() => void persistMonitoring({ dim_enabled: !localSession.dim_enabled })}
            >
              DIM -20dB
            </button>
            <button
              className="cyan"
              onClick={async () => {
                await onAction('spatial_sync_to_fl', {});
                await onRefresh();
                onNotify('Staged non-destructive Spatial -> FL Studio Change Plan.');
              }}
            >
              <ShieldCheck size={12} /> Sync to FL (Plan)
            </button>
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row" style={{ gap: 4 }}>
            <span className="tiny" style={{ marginRight: 2 }}>Monitor:</span>
            {LAYOUT_LIST.map((layout) => (
              <button
                key={layout}
                className={`tiny ${localSession.monitor_layout === layout ? 'active' : ''}`}
                onClick={() => void persistMonitoring({ monitor_layout: layout })}
              >
                {layout === 'binaural' ? 'Binaural' : layout}
              </button>
            ))}
          </div>

          <div className="row">
            <label className="tiny row" style={{ gap: 4 }}>
              Master {localSession.master_gain_db.toFixed(1)} dB
              <input
                id="spatial-master-gain"
                name="spatialMasterGain"
                aria-label="Master monitor gain dB"
                type="range"
                min={-36}
                max={6}
                step={0.5}
                value={localSession.master_gain_db}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setLocalSession((p) => (p ? { ...p, master_gain_db: val } : p));
                }}
                onPointerUp={(e) => void persistMonitoring({ master_gain_db: Number((e.target as HTMLInputElement).value) })}
                onKeyUp={(e) => void persistMonitoring({ master_gain_db: Number((e.target as HTMLInputElement).value) })}
                style={{ width: 88 }}
              />
            </label>

            <select
              id="spatial-preset-select"
              name="spatialPreset"
              aria-label="AI spatial preset"
              value={presetId}
              onChange={(e) => setPresetId(e.target.value)}
            >
              {serverSpatial.presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button
              onClick={async () => {
                const res = (await onAction('spatial_apply_preset', { preset_id: presetId })) as SpatialPayloadData;
                if (res.session) {
                  setLocalSession(res.session);
                  setSpeakerMeters(res.speaker_meters);
                  metersRef.current = res.speaker_meters;
                }
                onNotify(`Applied spatial preset "${presetId}".`);
              }}
            >
              <Sparkles size={12} /> Apply Preset
            </button>
            <button
              title="Reset nodes from FL Studio mixer"
              aria-label="Reset spatial session from project"
              onClick={async () => {
                const res = (await onAction('spatial_reset_from_project', {})) as SpatialPayloadData;
                if (res.session) {
                  setLocalSession(res.session);
                  setSpeakerMeters(res.speaker_meters);
                  metersRef.current = res.speaker_meters;
                }
                onNotify('Rebuilt spatial nodes from active FL Studio mixer tracks.');
              }}
            >
              <RotateCcw size={12} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: 3D Room View + Selected Node Inspector */}
      <div className="spatial-main-grid">
        <div className="card stack" style={{ gap: 8, padding: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row" style={{ gap: 4 }}>
              {([
                ['3d', '3D Orbit'],
                ['top', 'Top (X/Y)'],
                ['front', 'Front (X/Z)'],
                ['side', 'Side (Y/Z)'],
              ] as Array<[CameraView, string]>).map(([v, label]) => (
                <button
                  key={v}
                  className={`tiny ${cameraView === v ? 'cyan' : ''}`}
                  onClick={() => setCameraView(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            {selectedNode && (
              <div className="tiny mono">
                Ch {selectedNode.channel_number} <strong>{selectedNode.name}</strong> · X:{selectedNode.x.toFixed(2)} Y:{selectedNode.y.toFixed(2)} Z:{selectedNode.z.toFixed(2)}
              </div>
            )}
          </div>

          <canvas
            ref={canvasRef}
            className="spatial-room-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => void handlePointerUp(e)}
          />
        </div>

        {/* Selected Node Inspector & VST3 Binder */}
        <div className="card stack" style={{ gap: 8 }}>
          {selectedNode ? (
            <>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div className="row">
                  <span className="spatial-color-dot" style={{ background: selectedNode.color }} />
                  <strong style={{ fontSize: 13 }}>Ch {selectedNode.channel_number}: {selectedNode.name}</strong>
                </div>
                <span className={`badge ${selectedNode.sync_mode === 'vst3_panner' ? 'live' : 'sim'}`}>
                  {selectedNode.sync_mode === 'vst3_panner' ? 'VST3 3D' : selectedNode.sync_mode === 'stem_only' ? 'STEM' : 'MIXER'}
                </span>
              </div>

              <div className="row" style={{ gap: 4 }}>
                <button
                  className={`tiny ${selectedNode.kind === 'bed_712' ? 'active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => void persistNodePatch(selectedNode.id, { kind: 'bed_712' })}
                >
                  7.1.2 Bed
                </button>
                <button
                  className={`tiny ${selectedNode.kind === 'object' ? 'cyan' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => void persistNodePatch(selectedNode.id, { kind: 'object' })}
                >
                  3D Object
                </button>
                <button
                  className={`tiny ${selectedNode.muted ? 'danger' : ''}`}
                  onClick={() => void persistNodePatch(selectedNode.id, { muted: !selectedNode.muted })}
                >
                  M
                </button>
                <button
                  className={`tiny ${selectedNode.solo ? 'active' : ''}`}
                  onClick={() => void persistNodePatch(selectedNode.id, { solo: !selectedNode.solo })}
                >
                  S
                </button>
              </div>

              <div className="stack" style={{ gap: 6 }}>
                <label className="spatial-slider-lbl">
                  <span>X (Left / Right)</span><span className="mono">{selectedNode.x.toFixed(2)}</span>
                  <input id="sp-node-x" name="spatialNodeX" aria-label="Object X position" type="range" min={-1} max={1} step={0.01} value={selectedNode.x} onChange={(e) => applyLocalNodePatch(selectedNode.id, { x: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { x: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { x: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label className="spatial-slider-lbl">
                  <span>Y (Rear / Front)</span><span className="mono">{selectedNode.y.toFixed(2)}</span>
                  <input id="sp-node-y" name="spatialNodeY" aria-label="Object Y position" type="range" min={-1} max={1} step={0.01} value={selectedNode.y} onChange={(e) => applyLocalNodePatch(selectedNode.id, { y: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { y: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { y: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label className="spatial-slider-lbl">
                  <span>Z (Floor / Ceiling)</span><span className="mono">{selectedNode.z.toFixed(2)}</span>
                  <input id="sp-node-z" name="spatialNodeZ" aria-label="Object Z height" type="range" min={0} max={1} step={0.01} value={selectedNode.z} onChange={(e) => applyLocalNodePatch(selectedNode.id, { z: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { z: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { z: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label className="spatial-slider-lbl">
                  <span>Size / Spread</span><span className="mono">{Math.round(selectedNode.size * 100)}%</span>
                  <input id="sp-node-size" name="spatialNodeSize" aria-label="Object size spread" type="range" min={0} max={1} step={0.01} value={selectedNode.size} onChange={(e) => applyLocalNodePatch(selectedNode.id, { size: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { size: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { size: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label className="spatial-slider-lbl">
                  <span>Gain</span><span className="mono">{selectedNode.gain_db.toFixed(1)} dB</span>
                  <input id="sp-node-gain" name="spatialNodeGain" aria-label="Object gain dB" type="range" min={-36} max={6} step={0.5} value={selectedNode.gain_db} onChange={(e) => applyLocalNodePatch(selectedNode.id, { gain_db: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { gain_db: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { gain_db: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label className="spatial-slider-lbl">
                  <span>LFE Send</span><span className="mono">{Math.round(selectedNode.lfe_send * 100)}%</span>
                  <input id="sp-node-lfe" name="spatialNodeLfe" aria-label="LFE send amount" type="range" min={0} max={1} step={0.02} value={selectedNode.lfe_send} onChange={(e) => applyLocalNodePatch(selectedNode.id, { lfe_send: Number(e.target.value) })} onPointerUp={(e) => void persistNodePatch(selectedNode.id, { lfe_send: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistNodePatch(selectedNode.id, { lfe_send: Number((e.target as HTMLInputElement).value) })} />
                </label>
              </div>

              <div>
                <div className="tiny" style={{ marginBottom: 4 }}>Binaural Render Mode (Headphones)</div>
                <div className="row" style={{ gap: 4 }}>
                  {BINAURAL_MODES.map((m) => (
                    <button
                      key={m}
                      className={`tiny ${selectedNode.binaural_mode === m ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center', textTransform: 'capitalize' }}
                      onClick={() => void persistNodePatch(selectedNode.id, { binaural_mode: m })}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* FL Studio VST3 Spatial Panner Bridge */}
              <div className="stat-box stack" style={{ gap: 5 }}>
                <div className="tiny" style={{ fontWeight: 700 }}>FL VST3 Spatial Panner Binding</div>
                {selectedNode.vst_binding ? (
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="tiny">
                      <Link2 size={11} style={{ marginRight: 4 }} />
                      <strong>{selectedNode.vst_binding.plugin_name}</strong> ({selectedNode.vst_binding.target_key})
                    </span>
                    <button
                      className="tiny danger"
                      onClick={async () => {
                        const res = (await onAction('spatial_bind_vst3', { node_id: selectedNode.id, target_key: null })) as SpatialPayloadData;
                        if (res.session) setLocalSession(res.session);
                        onNotify(`Unbound VST3 panner from ${selectedNode.name}.`);
                      }}
                    >
                      <Unlink2 size={11} /> Unbind
                    </button>
                  </div>
                ) : (
                  <div className="tiny muted">Using FL Mixer sync (X-pan, width, gain, mute).</div>
                )}

                {serverSpatial.detected_vsts.length > 0 && (
                  <div className="row" style={{ gap: 4 }}>
                    <select
                      id="sp-vst-bind-select"
                      name="spatialVstBind"
                      aria-label="Detected spatial VST3 panner"
                      value={bindTarget}
                      onChange={(e) => setBindTarget(e.target.value)}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {serverSpatial.detected_vsts.map((v) => (
                        <option key={v.target_key} value={v.target_key}>
                          {v.plugin_name} ({v.target_key})
                        </option>
                      ))}
                    </select>
                    <button
                      className="tiny cyan"
                      onClick={async () => {
                        const res = (await onAction('spatial_bind_vst3', { node_id: selectedNode.id, target_key: bindTarget })) as SpatialPayloadData;
                        if (res.session) setLocalSession(res.session);
                        onNotify(`Bound ${selectedNode.name} to ${bindTarget}.`);
                      }}
                    >
                      Bind
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="muted">Select a Bed or Object in the 3D Room View.</div>
          )}
        </div>
      </div>

      {/* Bottom 3-Column Studio Deck */}
      <div className="spatial-deck-grid">
        {/* Column 1: Input Matrix (Beds & Objects Ch 1-128) */}
        <div className="card stack" style={{ gap: 6 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <span className="card-title" style={{ fontSize: 12 }}>Input Matrix (Ch 1–128)</span>
            <span className="tiny">{localSession.nodes.filter((n) => n.kind === 'bed_712').length} Bed / {localSession.nodes.filter((n) => n.kind === 'object').length} Obj</span>
          </div>
          <div className="spatial-input-list">
            {localSession.nodes.map((n) => {
              const isSel = n.id === selectedNode?.id;
              return (
                <div
                  key={n.id}
                  className={`spatial-input-row ${isSel ? 'selected' : ''}`}
                  onClick={() => setSelectedNodeId(n.id)}
                >
                  <span className="tiny mono" style={{ width: 22, opacity: 0.7 }}>{n.channel_number}</span>
                  <span className="spatial-color-dot" style={{ background: n.color }} />
                  <span style={{ flex: 1, fontSize: 11.5, fontWeight: isSel ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {n.name}
                  </span>
                  <span className="tiny badge" style={{ padding: '1px 5px', fontSize: 9.5 }}>
                    {n.kind === 'bed_712' ? 'BED' : 'OBJ'}
                  </span>
                  <span className="tiny mono" style={{ width: 30, textAlign: 'center', opacity: 0.75 }}>{n.binaural_mode}</span>
                  <div className="spatial-mini-meter">
                    <div style={{ width: `${clamp(n.peak * 100, 0, 100)}%`, background: n.muted ? '#64748b' : n.color }} />
                  </div>
                  <button
                    className={`tiny ${n.muted ? 'danger' : ''}`}
                    style={{ padding: '1px 4px', fontSize: 10 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      void persistNodePatch(n.id, { muted: !n.muted });
                    }}
                  >
                    M
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Column 2: Speaker Array Meters & Array Mutes */}
        <div className="card stack" style={{ gap: 6 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <span className="card-title" style={{ fontSize: 12 }}>Speaker Array ({localSession.monitor_layout.toUpperCase()})</span>
            <div className="row" style={{ gap: 3 }}>
              {(['floor', 'height', 'lfe'] as const).map((layer) => (
                <button
                  key={layer}
                  className={`tiny ${localSession.muted_arrays[layer] ? 'danger' : ''}`}
                  style={{ padding: '2px 5px', fontSize: 10 }}
                  onClick={() => void persistMonitoring({ muted_arrays: { [layer]: !localSession.muted_arrays[layer] } })}
                >
                  {localSession.muted_arrays[layer] ? <VolumeX size={10} /> : <Volume2 size={10} />} {layer.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="spatial-speaker-meters">
            {speakers.map((sp) => {
              const pct = clamp(sp.level * 100, 0, 100);
              const color =
                sp.muted
                  ? '#64748b'
                  : sp.layer === 'height'
                    ? '#38bdf8'
                    : sp.layer === 'lfe'
                      ? '#a855f7'
                      : '#22c55e';
              return (
                <div key={sp.id} className="spatial-sp-col" title={`${sp.label}: ${sp.db.toFixed(1)} dB`}>
                  <div className="spatial-sp-track">
                    <div className="spatial-sp-fill" style={{ height: `${pct}%`, background: color }} />
                  </div>
                  <span className="tiny mono" style={{ fontSize: 9.5 }}>{sp.label}</span>
                </div>
              );
            })}
          </div>

          {/* Head Tracking */}
          <div className="stat-box stack" style={{ gap: 4, marginTop: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="tiny" style={{ fontWeight: 700 }}>Head Tracking (HRTF Listener)</span>
              <button className="tiny" style={{ padding: '1px 6px' }} onClick={() => void persistMonitoring({ head_yaw_deg: 0, head_pitch_deg: 0 })}>
                Center
              </button>
            </div>
            <label className="spatial-slider-lbl">
              <span>Yaw</span><span className="mono">{localSession.head_yaw_deg.toFixed(0)}°</span>
              <input id="sp-head-yaw" name="headYawDeg" aria-label="Head tracking yaw degrees" type="range" min={-180} max={180} step={1} value={localSession.head_yaw_deg} onChange={(e) => setLocalSession((p) => (p ? { ...p, head_yaw_deg: Number(e.target.value) } : p))} onPointerUp={(e) => void persistMonitoring({ head_yaw_deg: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistMonitoring({ head_yaw_deg: Number((e.target as HTMLInputElement).value) })} />
            </label>
            <label className="spatial-slider-lbl">
              <span>Pitch</span><span className="mono">{localSession.head_pitch_deg.toFixed(0)}°</span>
              <input id="sp-head-pitch" name="headPitchDeg" aria-label="Head tracking pitch degrees" type="range" min={-60} max={60} step={1} value={localSession.head_pitch_deg} onChange={(e) => setLocalSession((p) => (p ? { ...p, head_pitch_deg: Number(e.target.value) } : p))} onPointerUp={(e) => void persistMonitoring({ head_pitch_deg: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => void persistMonitoring({ head_pitch_deg: Number((e.target as HTMLInputElement).value) })} />
            </label>
          </div>
        </div>

        {/* Column 3: Trims / Downmix, Atmos Loudness Compliance & ADM BWF Export */}
        <div className="card stack" style={{ gap: 8 }}>
          <div className="card-title" style={{ fontSize: 12 }}>Trims, Downmix & Loudness</div>

          <div className="stack" style={{ gap: 4 }}>
            <label className="spatial-slider-lbl">
              <span>Surround Trim</span><span className="mono">{localSession.trims.surround_trim_db.toFixed(1)} dB</span>
              <input id="sp-trim-surr" name="surroundTrimDb" aria-label="Surround trim dB" type="range" min={-12} max={6} step={0.5} value={localSession.trims.surround_trim_db} onChange={(e) => { const v = Number(e.target.value); setLocalSession((p) => (p ? { ...p, trims: { ...p.trims, surround_trim_db: v } } : p)); }} onPointerUp={(e) => void persistMonitoring({ trims: { surround_trim_db: Number((e.target as HTMLInputElement).value) } })} onKeyUp={(e) => void persistMonitoring({ trims: { surround_trim_db: Number((e.target as HTMLInputElement).value) } })} />
            </label>
            <label className="spatial-slider-lbl">
              <span>Height Trim</span><span className="mono">{localSession.trims.height_trim_db.toFixed(1)} dB</span>
              <input id="sp-trim-hgt" name="heightTrimDb" aria-label="Height trim dB" type="range" min={-12} max={6} step={0.5} value={localSession.trims.height_trim_db} onChange={(e) => { const v = Number(e.target.value); setLocalSession((p) => (p ? { ...p, trims: { ...p.trims, height_trim_db: v } } : p)); }} onPointerUp={(e) => void persistMonitoring({ trims: { height_trim_db: Number((e.target as HTMLInputElement).value) } })} onKeyUp={(e) => void persistMonitoring({ trims: { height_trim_db: Number((e.target as HTMLInputElement).value) } })} />
            </label>
            <div className="row" style={{ gap: 6 }}>
              <select id="sp-dm-51" name="downmix51" aria-label="5.1 downmix mode" value={localSession.trims.downmix_51} onChange={(e) => void persistMonitoring({ trims: { downmix_51: e.target.value } })} style={{ flex: 1 }}>
                <option value="standard">5.1 Standard</option>
                <option value="pro_logic_iix">5.1 PLIIx</option>
                <option value="direct">5.1 Direct</option>
              </select>
              <select id="sp-dm-20" name="downmix20" aria-label="Stereo downmix mode" value={localSession.trims.downmix_20} onChange={(e) => void persistMonitoring({ trims: { downmix_20: e.target.value } })} style={{ flex: 1 }}>
                <option value="lo_ro">2.0 Lo/Ro</option>
                <option value="lt_rt">2.0 Lt/Rt</option>
              </select>
            </div>
          </div>

          {/* Atmos Loudness Compliance Card */}
          <div className="stat-box stack" style={{ gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="tiny" style={{ fontWeight: 700 }}>BS.1770-4 Loudness</span>
              {loudness ? (
                <span className={`badge ${loudness.compliant ? 'live' : 'red'}`}>
                  {loudness.compliant ? <><CheckCircle2 size={10} /> COMPLIANT</> : 'OVER TARGET'}
                </span>
              ) : (
                <span className="tiny muted">Run render to measure</span>
              )}
            </div>
            <div className="grid-2" style={{ gap: 4 }}>
              <div className="tiny mono">Int: <strong>{loudness ? `${loudness.integrated_lkfs} LKFS` : '—'}</strong> / -18</div>
              <div className="tiny mono">TP: <strong>{loudness ? `${loudness.true_peak_dbtp} dBTP` : '—'}</strong> / -1.0</div>
              <div className="tiny mono">ST: {loudness ? `${loudness.short_term_lkfs} LKFS` : '—'}</div>
              <div className="tiny mono">LRA: {loudness ? `${loudness.lra_lu} LU` : '—'}</div>
            </div>
          </div>

          {/* Stem Import & 24-bit/48kHz / ADM BWF Export */}
          <div className="row" style={{ gap: 4 }}>
            <input
              id="sp-stem-dir"
              name="stemDirectory"
              aria-label="FL split-mixer stems directory"
              type="text"
              placeholder="Split-mixer WAV folder..."
              value={stemDir}
              onChange={(e) => setStemDir(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            />
            <button
              className="tiny"
              onClick={async () => {
                if (!stemDir.trim()) return;
                try {
                  const res = (await onAction('spatial_import_stems', { directory: stemDir.trim() })) as {
                    matched: number;
                    files: string[];
                    spatial: SpatialPayloadData;
                  };
                  if (res.spatial?.session) setLocalSession(res.spatial.session);
                  onNotify(`Matched ${res.matched}/${res.files.length} WAV stem(s).`);
                } catch (err) {
                  onNotify(`Stem import error: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
            >
              <FolderOpen size={11} /> Import Stems
            </button>
          </div>

          <div className="grid-2" style={{ gap: 4 }}>
            <button className="primary" disabled={busyExport !== null} style={{ justifyContent: 'center' }} onClick={() => void handleExport('adm_bwf')}>
              <Download size={12} /> {busyExport === 'adm_bwf' ? 'Exporting...' : 'ADM BWF (.wav)'}
            </button>
            <button className="cyan" disabled={busyExport !== null} style={{ justifyContent: 'center' }} onClick={() => void handleExport('binaural')}>
              <Download size={12} /> {busyExport === 'binaural' ? 'Rendering...' : 'Binaural WAV'}
            </button>
            <button disabled={busyExport !== null} style={{ justifyContent: 'center' }} onClick={() => void handleExport('2.0')}>
              <Download size={12} /> {busyExport === '2.0' ? 'Rendering...' : 'Stereo 2.0 WAV'}
            </button>
            <button disabled={busyExport !== null} style={{ justifyContent: 'center' }} onClick={() => void handleExport('7.1.4')}>
              <Download size={12} /> {busyExport === '7.1.4' ? 'Rendering...' : '7.1.4 Bed WAV'}
            </button>
          </div>
          {lastExportMsg && <div className="tiny mono" style={{ wordBreak: 'break-all' }}>{lastExportMsg}</div>}
        </div>
      </div>
    </div>
  );
};

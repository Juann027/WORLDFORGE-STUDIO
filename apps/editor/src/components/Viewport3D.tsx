import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { TerrainSample } from '@worldforge/worldgen';
import { blockColor, parseColor } from '../lib/colors';

/** Malha de altura da amostra (visualização, não renderer do Minecraft). */
export function Viewport3D({ sample, colors }: { sample: TerrainSample; colors: Record<string, string> }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#8fb3d9');
    const span = sample.width * sample.step;
    const camera = new THREE.PerspectiveCamera(50, el.clientWidth / el.clientHeight, 1, span * 8);
    camera.position.set(span * 0.6, span * 0.5, span * 0.6);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, sample.seaLevel, 0);
    scene.add(new THREE.HemisphereLight('#ffffff', '#445566', 1.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4); sun.position.set(1, 2, 0.5); scene.add(sun);

    const geo = new THREE.PlaneGeometry(span, span, sample.width - 1, sample.depth - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const pal = sample.surfacePalette.map((b) => parseColor(blockColor(b, colors)));
    for (let k = 0; k < pos.count; k++) {
      pos.setY(k, sample.heights[k]);
      const c = pal[sample.surface[k]] ?? [128, 128, 128];
      col.set([c[0] / 255, c[1] / 255, c[2] / 255], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })));
    const water = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#2f5fd0', transparent: true, opacity: 0.55 }));
    water.position.y = sample.seaLevel + 0.5;
    scene.add(water);

    let raf = 0;
    const loop = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    loop();
    const ro = new ResizeObserver(() => { renderer.setSize(el.clientWidth, el.clientHeight); camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); });
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); geo.dispose(); renderer.dispose(); el.removeChild(renderer.domElement); };
  }, [sample, colors]);
  return (
    <div className="sample three">
      <div className={`badge-src ${sample.source === 'native' ? 'native' : 'approx'}`}>{sample.source === 'native' ? 'NATIVO' : 'APROXIMADO'} · 3D (arraste para orbitar)</div>
      <div ref={host} className="three-host" />
    </div>
  );
}

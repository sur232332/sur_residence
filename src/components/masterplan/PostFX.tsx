import React, { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';

/** Cinematic vignette (same falloff as the `postprocessing` library: offset 0.15, darkness 0.45) */
const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, offset: { value: 0.15 }, darkness: { value: 0.45 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float offset; uniform float darkness; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= 1.0 - smoothstep(offset * 0.799, 0.8, d * (darkness + offset));
      gl_FragColor = c;
    }`,
};

/**
 * Ultra-light post stack, no extra npm dependency (three's own passes):
 * render (no MSAA) -> Bloom (half-res, mip blur) -> Vignette -> ACES output -> cheap FXAA.
 * No SSAO / SSR, so it stays smooth on integrated GPUs.
 */
export const PostFX: React.FC = () => {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  const fx = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(size.width, size.height, { type: THREE.HalfFloatType, samples: 0 });
    const composer = new EffectComposer(gl, target);
    const bloom = new UnrealBloomPass(new THREE.Vector2(size.width / 2, size.height / 2), 0.35, 0.55, 0.9);
    const fxaa = new ShaderPass(FXAAShader);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(new ShaderPass(VignetteShader));
    composer.addPass(new OutputPass());
    composer.addPass(fxaa);
    return { composer, fxaa, bloom };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera]);

  useEffect(() => {
    const pr = gl.getPixelRatio();
    fx.composer.setPixelRatio(pr);
    fx.composer.setSize(size.width, size.height);
    fx.bloom.resolution.set(size.width / 2, size.height / 2);
    fx.fxaa.material.uniforms['resolution'].value.set(1 / (size.width * pr), 1 / (size.height * pr));
  }, [fx, gl, size]);

  useEffect(() => () => fx.composer.dispose(), [fx]);

  // priority 1 -> takes over rendering from R3F's default render call
  useFrame(() => fx.composer.render(), 1);
  return null;
};

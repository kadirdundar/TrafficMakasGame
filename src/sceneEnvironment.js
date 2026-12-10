// Per-material reflection strength under a shared scene environment.
//
// three.js (r170) ignores `material.envMapIntensity` when the material has no envMap of its own
// and lights it from `scene.environment`: every such material then reflects at
// `scene.environmentIntensity`, so glass, chrome and matte plastic all looked the same.
// A material passed through followSceneEnvironment() takes the scene's environment as its own
// envMap just before each draw (the same texture, so the shader program does not change) and
// reflects at its own envMapIntensity × the scene's environmentIntensity. The scene value stays
// the overall knob (garage 0.55, road 0.85); the material value is its share of it.
//
// Game code keeps reading and writing material.envMapIntensity as before: a value written since
// the last draw becomes the new base. The base lives in userData so a clone keeps it.

function follow(renderer, scene) {
  const env = scene.environment;
  if (this.envMap !== env) this.envMap = env;
  const u = this.userData;
  if (this.envMapIntensity !== u.envScaled) u.envBase = this.envMapIntensity;
  const scaled = u.envBase * (scene.environmentIntensity ?? 1);
  this.envMapIntensity = scaled;
  u.envScaled = scaled;
}

export function followSceneEnvironment(material) {
  if (material?.isMeshStandardMaterial && material.onBeforeRender !== follow) {
    material.onBeforeRender = follow;
  }
  return material;
}

export const followsSceneEnvironment = (material) => material?.onBeforeRender === follow;

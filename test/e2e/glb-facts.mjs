// Read-only facts from a .vrm/.glb JSON chunk. args: path to the file
import { openSync, readSync, closeSync } from 'node:fs'
const fd = openSync(process.argv[2], 'r')
const head = Buffer.alloc(20); readSync(fd, head, 0, 20, 0)
const len = head.readUInt32LE(12)
const body = Buffer.alloc(len); readSync(fd, body, 0, len, 20); closeSync(fd)
const g = JSON.parse(body.toString('utf8'))
const v0 = g.extensions?.VRM, v1 = g.extensions?.VRMC_vrm
const prims = (g.meshes ?? []).reduce((n, m) => n + m.primitives.length, 0)
console.log(JSON.stringify({
  generator: g.asset?.generator, spec: v0 ? 'VRM 0.x' : v1 ? 'VRM 1.0' : 'none', exporter: v0?.exporterVersion,
  images: g.images?.length, textures: g.textures?.length, materials: g.materials?.length, meshes: g.meshes?.length, primitives: prims,
  expressions: v0 ? v0.blendShapeMaster?.blendShapeGroups?.map(b => b.presetName + ':' + b.name) : Object.keys(v1?.expressions?.preset ?? {}),
  licence: v0 ? { allowedUserName: v0.meta?.allowedUserName, licenseName: v0.meta?.licenseName, commercialUssageName: v0.meta?.commercialUssageName } : v1?.meta?.licenseUrl,
  springGroups: v0?.secondaryAnimation?.boneGroups?.length, springBones: v0?.secondaryAnimation?.boneGroups?.reduce((n, b) => n + (b.bones?.length ?? 0), 0)
}))

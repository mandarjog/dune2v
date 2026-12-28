/* global Dune2 */
/**
 * The one conversion between simulation map space and the 3D world.
 * Map x → world +x, map y → world +z, world +y is up.
 * A map facing of 0 points along +x; increasing facing turns clockwise seen from above.
 * Every model and the camera face local -z.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TILE = 10; // meters per tile

  D.FPFrame = {
    TILE,

    toWorldX(mx) {
      return mx * TILE;
    },
    toWorldZ(my) {
      return my * TILE;
    },
    toMapX(wx) {
      return wx / TILE;
    },
    toMapY(wz) {
      return wz / TILE;
    },

    /** World-space unit direction for a map facing. */
    dir(facing) {
      return { x: Math.cos(facing), z: Math.sin(facing) };
    },

    /** Map facing for a world-space direction. */
    facingFromDir(wx, wz) {
      return Math.atan2(wz, wx);
    },

    /** rotation.y that points a -z-fronted object along a map facing. */
    yaw(facing) {
      const d = D.FPFrame.dir(facing);
      return Math.atan2(-d.x, -d.z);
    },

    /** Map facing of a -z-fronted object with rotation.y = yaw. */
    facingFromYaw(yaw) {
      return D.FPFrame.facingFromDir(-Math.sin(yaw), -Math.cos(yaw));
    },

    angleDiff(from, to) {
      let d = (to - from) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    },

    turnToward(from, to, maxStep) {
      const d = D.FPFrame.angleDiff(from, to);
      if (Math.abs(d) <= maxStep) return to;
      return from + Math.sign(d) * maxStep;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);

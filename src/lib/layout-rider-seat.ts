/**
 * Where something that rides something else is placed.
 *
 * A rider is drawn from its seat (`attachedLocal`), measured from what it rides. The place it was
 * written at (`transform`) is not touched when its vehicle moves, so after that the two differ:
 * whoever reads the written place and moves the rider from there throws it back to where the
 * vehicle once was. This is the place to read.
 */

import type { Entity, Scene } from '@/vendor/blockout/engine/types';

type Seat = NonNullable<Entity['attachedLocal']>;
type Place = Entity['transform'];

/** How a rider sits on what it rides: where it is from there, and how it is turned. */
export function seatOn(vehicle: Place, rider: Place): Seat {
  const heading = vehicle.rotationY;
  const dx = rider.position.x - vehicle.position.x;
  const dz = rider.position.z - vehicle.position.z;
  return {
    x: dx * Math.cos(heading) - dz * Math.sin(heading),
    y: rider.position.y - vehicle.position.y,
    z: dx * Math.sin(heading) + dz * Math.cos(heading),
    rotY: rider.rotationY - heading,
  };
}

/** Nearer than this the written place is the place: sums of sines are not exact. */
const SAME = 1e-6;

/**
 * Where an entity is placed: on its vehicle's place where it rides one, else where it is written.
 * One with marks of its own follows them and is not carried.
 */
export function layoutPlaceOf(scene: Pick<Scene, 'entities' | 'blocking'>, entity: Entity): Place {
  return placeOf(scene, entity, scene.entities.length);
}

function placeOf(scene: Pick<Scene, 'entities' | 'blocking'>, entity: Entity, hops: number): Place {
  const { attachedTo, attachedLocal: seat, transform: written } = entity;
  if (attachedTo === undefined || !seat || hops <= 0) return written;
  if (scene.blocking.some((take) => take.tracks.some((track) => track.entityId === entity.id && track.marks.length > 0))) return written;
  const vehicle = scene.entities.find((candidate) => candidate.id === attachedTo);
  if (!vehicle) return written;
  const { position, rotationY } = placeOf(scene, vehicle, hops - 1);
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const near = (value: number, was: number): number => (Math.abs(value - was) < SAME ? was : value);
  return {
    position: {
      x: near(position.x + seat.x * cos + seat.z * sin, written.position.x),
      y: near(position.y + seat.y, written.position.y),
      z: near(position.z - seat.x * sin + seat.z * cos, written.position.z),
    },
    rotationY: near(rotationY + seat.rotY, written.rotationY),
    scale: written.scale,
  };
}

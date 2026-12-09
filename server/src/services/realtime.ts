import type { Server } from 'socket.io';

/**
 * Holds the Socket.IO server so services can emit without importing sockets/.
 * Rooms:
 *   admins            every staff member
 *   person:<id>       a citizen's own registry record
 *   zone:<id>         citizens living in a hazard zone
 *   citizens          every connected citizen
 */
let io: Server | null = null;

export function setIo(server: Server | null): void {
  io = server;
}

export function getIo(): Server | null {
  return io;
}

export const realtime = {
  toAdmins(event: string, payload: unknown): void {
    io?.to('admins').emit(event, payload);
  },
  toPerson(personId: string, event: string, payload: unknown): void {
    io?.to(`person:${personId}`).emit(event, payload);
  },
  toZones(zoneIds: string[], event: string, payload: unknown): void {
    if (!io || zoneIds.length === 0) return;
    io.to(zoneIds.map((z) => `zone:${z}`)).emit(event, payload);
  },
  toCitizens(event: string, payload: unknown): void {
    io?.to('citizens').emit(event, payload);
  },
  /** Citizens logged in with this (OTP-verified) phone number. */
  toPhone(phone: string, event: string, payload: unknown): void {
    io?.to(`phone:${phone}`).emit(event, payload);
  },
};

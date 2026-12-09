import type { Server as HttpServer } from 'node:http';

import { Server } from 'socket.io';

import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../db/pool.js';
import { setIo } from '../services/realtime.js';
import { decodeAnyAccessToken } from '../services/tokenService.js';

/**
 * Socket.IO with authenticated rooms. The handshake must carry a valid JWT
 * (`auth: { token }`); rooms are derived from the verified token, never from
 * what the client asks for.
 *   staff    -> admins                       (person_event, entity_change, alert_created)
 *   citizen  -> person:<id>, zone:<id>..., phone:<phone>, citizens   (my_status, alert, family_status)
 */
export function attachSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: env.clientOrigin === '*' ? true : env.clientOrigin.split(',') },
  });

  io.use((socket, next) => {
    const token =
      (socket.handshake.auth as { token?: string } | undefined)?.token ??
      (typeof socket.handshake.query.token === 'string' ? socket.handshake.query.token : undefined);
    const decoded = token ? decodeAnyAccessToken(token) : null;
    if (!decoded) {
      next(new Error('unauthorized'));
      return;
    }
    socket.data.auth = decoded;
    next();
  });

  io.on('connection', async (socket) => {
    const auth = socket.data.auth as ReturnType<typeof decodeAnyAccessToken>;
    try {
      if (auth?.kind === 'staff') {
        await socket.join('admins');
        socket.emit('ready', { role: auth.payload.role, rooms: ['admins'] });
      } else if (auth?.kind === 'citizen') {
        const rooms = ['citizens', `phone:${auth.payload.phoneNumber}`];
        const { rows } = await pool.query<{ person_id: string; zone_id: string | null }>(
          `SELECT p.id AS person_id, hz.zone_id
             FROM persons p LEFT JOIN household_zones hz ON hz.household_id = p.household_id
            WHERE p.user_id = $1`,
          [auth.payload.userId],
        );
        if (rows[0]) rooms.push(`person:${rows[0].person_id}`);
        for (const r of rows) if (r.zone_id) rooms.push(`zone:${r.zone_id}`);
        await socket.join(rooms);
        socket.emit('ready', { role: 'CITIZEN', rooms: rooms.length });
      }
    } catch (err) {
      logger.warn({ err }, 'Socket room join failed');
    }

    socket.on('disconnect', (reason) => {
      logger.debug({ socketId: socket.id, reason }, 'Socket disconnected');
    });
  });

  setIo(io);
  return io;
}

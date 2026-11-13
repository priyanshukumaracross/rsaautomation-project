/**
 * Realtime hub — the only place services touch Socket.IO.
 * Rooms:
 *   customer:<id>  every device of a customer
 *   vendor:<id>    every device of a vendor
 *   case:<id>      anyone watching one case (CRM agents, the customer, the partner)
 *   crm            all CRM agents
 */
let io = null;

export function setIo(instance) {
  io = instance;
}

const safeEmit = (room, event, payload) => {
  if (!io) return;
  io.to(room).emit(event, payload);
};

export const toCustomer = (id, event, payload) => safeEmit(`customer:${id}`, event, payload);
export const toVendor = (id, event, payload) => safeEmit(`vendor:${id}`, event, payload);
export const toCase = (id, event, payload) => safeEmit(`case:${id}`, event, payload);
export const toCrm = (event, payload) => safeEmit('crm', event, payload);

export function isVendorConnected(id) {
  return !!io && (io.sockets.adapter.rooms.get(`vendor:${id}`)?.size || 0) > 0;
}

export function connectedCount() {
  return io ? io.engine.clientsCount : 0;
}

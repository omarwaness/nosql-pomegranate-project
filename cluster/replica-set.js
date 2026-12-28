// Health check of the first member of each replica set. The first time, it also creates
// the set. The member is healthy once the set has a primary.
const { REPLICA_SET, MEMBERS, CONFIG_SERVER } = process.env;

let ready = false;
try {
  ready = rs.status().members.some((member) => member.stateStr === "PRIMARY");
} catch (error) {
  if (error.codeName !== "NotYetInitialized") throw error;
  rs.initiate({
    _id: REPLICA_SET,
    ...(CONFIG_SERVER ? { configsvr: true } : {}),
    members: MEMBERS.split(",").map((host, _id) => ({ _id, host: `${host}:27017` })),
  });
}
if (!ready) quit(1);

// How every script connects to Oracle. The password comes from the .env file.
export const connectionSettings = {
  user: "marine",
  password: process.env.MARINE_PWD,
  connectString: process.env.ORACLE_CONNECT ?? "127.0.0.1:1521/FREEPDB1",
};

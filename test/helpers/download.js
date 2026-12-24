// Runs before the tests and downloads the test database if it is not on this computer yet.
// The test files start together, and several of them downloading at once break each other's download.
import { MongoBinary } from 'mongodb-memory-server-core';

await MongoBinary.getPath();

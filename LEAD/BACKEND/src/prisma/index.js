import { PrismaClient } from '@prisma/client';

import { scopeClient } from "../workspace/runtime.js";
const prisma = scopeClient(new PrismaClient());

export default prisma;

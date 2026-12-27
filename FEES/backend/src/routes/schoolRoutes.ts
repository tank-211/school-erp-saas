import { Router, Request, Response } from 'express';
import prisma from '../config/database';
import { currentWorkspace } from '../workspace/runtime';
import { authenticate } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

/**
 * /api/school: the caller's own school (from the token).
 *   GET /profile  name, address and contact details for invoices and receipts
 *   GET /lookups  classes with sections, and academic years, for filters
 */
const router = Router();
router.use(authenticate);

const schoolOf = (req: Request) => {
  const id = String(req.user?.schoolId ?? '');
  if (!/^\d+$/.test(id)) {
    const e: any = new Error('This requires a school user account');
    e.status = 403;
    throw e;
  }
  return BigInt(id);
};

router.get('/profile', asyncHandler(async (req: Request, res: Response) => {
  const school = await prisma.school.findUnique({
    where: { id: schoolOf(req) },
    select: { name: true, address: true, city: true, state: true, postal_code: true, country: true, phone: true, email: true, principal_name: true },
  });
  if (!school) return res.status(404).json({ success: false, message: 'School not found' });
  const branding = await prisma.$queryRaw<Array<{logo_data:string}>>`SELECT logo_data FROM public.school_branding WHERE school_id=${schoolOf(req)}`;
  const branchId = currentWorkspace()?.branchId;
  const branch = branchId ? (await prisma.$queryRaw<Array<{name:string;address:string|null;email:string|null;phone:string|null;logo_data:string|null}>>`SELECT name,address,email,phone,logo_data FROM public.school_branch WHERE school_id=${schoolOf(req)} AND id=${BigInt(branchId)}`)[0] : null;
  res.json({
    success: true,
    data: {
      name: branch?.name || school.name,
      logo: branch?.logo_data || branding[0]?.logo_data || null,
      city: school.city || null,
      address: branch?.address || [school.address, school.city, school.state, school.postal_code].filter(Boolean).join(', '),
      phone: branch?.phone || school.phone,
      email: branch?.email || school.email,
      principal: school.principal_name,
    },
  });
}));

router.get('/lookups', asyncHandler(async (req: Request, res: Response) => {
  const sid = schoolOf(req);
  const [classes, years, branches] = await Promise.all([
    prisma.school_class.findMany({
      where: { school_id: sid },
      select: { id: true, class_name: true, section: { select: { id: true, section_name: true }, orderBy: { section_name: 'asc' } } },
      orderBy: { class_numeric_value: 'asc' },
    }),
    prisma.academic_year.findMany({
      where: { school_id: sid },
      select: { id: true, year_name: true, is_active: true, status: true },
      orderBy: { start_date: 'desc' },
    }),
    prisma.$queryRaw<Array<{id:string;name:string;active:boolean}>>`SELECT id::text,name,active FROM public.school_branch WHERE school_id=${sid} ORDER BY name`,
  ]);
  res.json({
    success: true,
    data: {
      branches,
      classes: classes.map((c) => ({
        id: c.id.toString(),
        name: c.class_name,
        sections: c.section.map((s) => ({ id: s.id.toString(), name: s.section_name })),
      })),
      academicYears: years.map((y) => ({
        id: y.id.toString(),
        name: y.year_name,
        isActive: Boolean(y.is_active || y.status === 'active'),
      })),
    },
  });
}));

export default router;

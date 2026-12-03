import { z } from 'zod'

/**
 * Express middleware that validates req.body against a Zod schema.
 * Returns HTTP 400 with { error: "Validation failed", details: [...] } on failure.
 *
 * @param {import('zod').ZodSchema} schema
 */
export function validateRequest(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body)
    if (!result.success) {
      const details = (result.error.issues || result.error.errors || []).map((err) => ({
        path: err.path.join('.'),
        message: err.message,
      }))
      return res.status(400).json({
        error: 'Validation failed',
        details,
      })
    }

    req.body = result.data
    next()
  }
}

// Pre-defined schemas for core production endpoints
export const loginSchema = z.object({
  institutionId: z.union([z.string(), z.number()]).optional(),
  email: z.string().email('Invalid email address').optional(),
  username: z.string().min(1).optional(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  role: z.string().optional(),
}).refine((data) => Boolean(data.email || data.username), {
  message: 'Either email or username is required',
  path: ['email'],
})

export const registerUserSchema = z.object({
  institutionId: z.union([z.string(), z.number()]).optional(),
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email address').or(z.string().min(1)).optional(),
  username: z.string().min(1).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  role: z.string().min(1, 'Role is required'),
  phone: z.string().optional(),
  adminPhone: z.string().optional(),
}).passthrough().refine((data) => Boolean(data.email || data.username), {
  message: 'Email or username is required',
  path: ['email'],
})

export const registerInstitutionSchema = z.object({
  name: z.string().min(1, 'Name is required').optional(),
  institutionName: z.string().min(1).optional(),
  subdomain: z.string().min(1, 'Subdomain is required'),
  adminName: z.string().optional(),
  adminEmail: z.string().email('Invalid admin email').optional(),
  email: z.string().email('Invalid email').optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').optional(),
  phone: z.string().optional(),
  adminPhone: z.string().optional(),
  institutionType: z.string().optional(),
  studentStrength: z.string().optional(),
  cityState: z.string().optional(),
  gstin: z.string().optional(),
  designation: z.string().optional(),
  termsConsent: z.boolean().optional(),
  enablePilot: z.boolean().optional(),
}).passthrough().refine((data) => Boolean(data.name || data.institutionName), {
  message: 'Institution name is required',
  path: ['name'],
}).refine((data) => Boolean(data.adminEmail || data.email), {
  message: 'Admin email is required',
  path: ['adminEmail'],
})

export const officerPromptSchema = z.object({
  prompt: z.string().max(5000, 'Prompt cannot exceed 5000 characters').optional(),
  reportType: z.string().max(5000).optional(),
  action: z.string().max(5000).optional(),
  actionType: z.string().optional(),
  criterion: z.union([z.string(), z.number()]).optional(),
  criterionNumber: z.union([z.string(), z.number()]).optional(),
  selectedCriterion: z.union([z.string(), z.number()]).optional(),
  messages: z.array(z.any()).optional(),
  digitalTwin: z.any().optional(),
}).passthrough().refine(
  (data) => {
    if ('prompt' in data && (typeof data.prompt !== 'string' || data.prompt.trim() === '')) {
      return false
    }
    return true
  },
  {
    message: 'Prompt cannot be empty',
    path: ['prompt'],
  }
)

export const aiChatSchema = z.object({
  message: z.string().max(5000, 'Message cannot exceed 5000 characters').optional(),
  messages: z.array(z.any()).optional(),
  institutionId: z.string().optional(),
  digitalTwin: z.any().optional(),
}).refine((data) => Boolean(data.message || (data.messages && data.messages.length > 0)), {
  message: 'Either message or messages array is required',
  path: ['message'],
})

// Feature 67 & 68: Strict Zod validation schemas for POST/PUT endpoints
export const studentLoginSchema = z.object({
  rollNumber: z.string().min(1, 'Roll number is required').optional(),
  roll_number: z.string().min(1).optional(),
  dob: z.string().min(6, 'Date of birth is required'),
  institutionId: z.union([z.string(), z.number()]).optional()
}).passthrough().refine((data) => Boolean(data.rollNumber || data.roll_number), {
  message: 'Roll number is required',
  path: ['rollNumber']
})

export const bulkImportStudentsSchema = z.object({
  students: z.array(
    z.object({
      rollNumber: z.string().min(1).optional(),
      roll_number: z.string().min(1).optional(),
      name: z.string().optional(),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      dob: z.string().optional(),
      email: z.string().email().optional().or(z.literal('')),
      phone: z.string().optional(),
      department: z.string().optional(),
      program: z.string().optional(),
      semester: z.union([z.string(), z.number()]).optional(),
      batch: z.string().optional()
    }).passthrough().refine((data) => Boolean(data.rollNumber || data.roll_number), {
      message: 'Roll number is required for each student',
      path: ['rollNumber']
    })
  ).min(1, 'Students array must contain at least one record')
}).passthrough()

export const grievanceSchema = z.object({
  studentId: z.union([z.string(), z.number()]).optional(),
  rollNumber: z.string().optional(),
  title: z.string().min(1, 'Title is required'),
  description: z.string().min(1, 'Description is required'),
  category: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional()
}).passthrough()

export const admissionApplicationSchema = z.object({
  name: z.string().min(1, 'Applicant name is required'),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  gpa: z.number().min(0).max(10).optional(),
  annualIncome: z.number().min(0).optional(),
  testScore: z.number().min(0).optional(),
  category: z.string().optional(),
  department: z.string().optional()
}).passthrough()

export const facultyImportSchema = z.object({
  faculty: z.array(
    z.object({
      name: z.string().min(1, 'Faculty name is required'),
      email: z.string().email('Valid email is required'),
      department: z.string().min(1, 'Department is required'),
      designation: z.string().optional(),
      phone: z.string().optional()
    }).passthrough()
  ).min(1, 'Faculty array must contain at least one record')
}).passthrough()

export const courseImportSchema = z.object({
  courses: z.array(
    z.object({
      code: z.string().min(1, 'Course code is required'),
      title: z.string().optional(),
      name: z.string().optional(),
      credits: z.union([z.string(), z.number()]).optional(),
      department: z.string().optional()
    }).passthrough().refine((c) => Boolean(c.title || c.name), {
      message: 'Course title or name is required'
    })
  ).min(1, 'Courses array must contain at least one record')
}).passthrough()

export const certificateGenerationSchema = z.object({
  studentRoll: z.string().min(1, 'Student roll is required').optional(),
  rollNumber: z.string().min(1).optional(),
  studentName: z.string().min(1, 'Student name is required'),
  purpose: z.string().optional(),
  academicYear: z.string().optional(),
  department: z.string().optional()
}).passthrough().refine((data) => Boolean(data.studentRoll || data.rollNumber), {
  message: 'Student roll number is required',
  path: ['studentRoll']
})

export default validateRequest

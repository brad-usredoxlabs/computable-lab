export const roles = {
  formulation: { nouns: ['formulation', 'recipe'], destination: 'run-plan' },
  protocol: { nouns: ['protocol', 'procedure', 'sop'], destination: 'protocol-workbench' },
} as const
export type Role = keyof typeof roles

export const roleNames = Object.keys(roles) as Role[]
export const prefix = (role: Role) => (role === 'protocol' ? 'procedure' : role)

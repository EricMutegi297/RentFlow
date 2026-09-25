export const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0,
})

export function shortDate(value?: string) {
  if (!value) return '-'
  return new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium' }).format(new Date(value))
}

export function propertyName(properties: Array<{ id: string; name: string }>, id: string) {
  return properties.find((property) => property.id === id)?.name || 'Unknown property'
}


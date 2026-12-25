export interface Person {
  id: string;
  name: string;
  /** Si es un amigo de la app: su id de usuario. Sin él, es un nombre libre. */
  userId?: string;
  /** Se unio por enlace escribiendo su propio nombre: a todos se les muestra ese nombre, no el de su perfil. */
  selfNamed?: boolean;
}

export interface Assignment {
  id: string;
  units: number;
  personIds: string[];
}

export interface TicketLine {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  assignments: Assignment[];
}

export interface Category {
  id: string;
  user_id?: string;
  name: string;
  /** Clave del icono elegido (ver utils/categoryIcons). Sin valor: se sugiere por el nombre. */
  icon?: string | null;
  created_at?: string;
}

export type TicketStatus = 'borrador' | 'repartido' | 'pagado';

export interface Ticket {
  /** El propietario lo ha archivado: sale de la lista principal pero conserva pagos y saldos. */
  archived?: boolean;
  id: string;
  merchant: string;
  date: string;
  totalAmount: number;
  categoryId?: string;
  status?: TicketStatus;
  imageBase64?: string;
  paidById?: string;
  /** Participantes sin cuenta (o sin vincular) que el propietario ha marcado como pagados. */
  paidPersonIds?: string[];
  participants: Person[];
  lines: TicketLine[];
  discardedLines: TicketLine[]; // Nuevo: para elementos quitados del cálculo
  createdAt: number;
  /** Contador de cambios hechos por invitados (lo sube el servidor). */
  rev?: number;
}

export type SortField = 'date' | 'name' | 'amount';
export type SortDirection = 'asc' | 'desc';

export interface TicketSortConfig {
  field: SortField;
  direction: SortDirection;
}

export interface AppState {
  view: 'home' | 'list' | 'detail' | 'people' | 'settings' | 'friends' | 'shared';
  selectedTicketId?: string;
}

import { AppNotification } from '../notificationsService';

/** Título y cuerpo de un aviso. Una sola fuente para Amigos e Inicio. */
export const notificationText = (
  n: AppNotification,
  who: string,
  amount: string | null
): { title: string; body: string } => {
  const merchant = n.merchant || 'Ticket sin nombre';
  switch (n.type) {
    case 'friend_request':
      return { title: `${who} quiere ser tu amigo`, body: '' };
    case 'friend_accepted':
      return { title: `${who} ha aceptado tu solicitud`, body: 'Ya sois amigos.' };
    case 'added_to_ticket':
      return {
        title: `${who} te ha añadido a «${merchant}»`,
        body: 'Ya puedes ver el reparto y lo que te toca pagar.',
      };
    case 'member_joined':
      return { title: `${who} se ha unido a «${merchant}»`, body: 'Entró con tu enlace de invitación.' };
    case 'payment_sent':
      return {
        title: `${who} dice que te ha pagado`,
        body: `${amount ? `${amount} del ticket` : 'Del ticket'} «${merchant}». Confírmalo cuando lo hayas recibido.`,
      };
    case 'payment_confirmed':
      return { title: `${who} ha confirmado tu pago`, body: `Ticket «${merchant}». Queda como pagado.` };
    case 'payment_reopened':
      return {
        title: `${who} dice que no ha recibido tu pago`,
        body: `Ticket «${merchant}». Vuelve a estar pendiente.`,
      };
    case 'payment_reminder':
      return {
        title: `Recordatorio de ${who}`,
        body: `${amount ? `Te recuerda ${amount} del` : 'Te recuerda tu parte del'} ticket «${merchant}».`,
      };
    case 'ticket_deleted':
      return {
        title: `${who} ha eliminado «${merchant}»`,
        body: 'Ya no aparece en tu lista, junto con sus pagos registrados.',
      };
    default:
      return { title: who, body: '' };
  }
};

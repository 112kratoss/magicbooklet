import { CheckCircle2, Mail } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import {
  ADMIN_CONTACT_FILTERS,
  CONTACT_PAGE_SIZE,
  type AdminContactFilter,
  type AdminContactMessage,
  type AdminContactPage,
} from '@/lib/admin-contact-service';

import { ChoiceLinks, EmptyState, Pagination, formatRelative, formatTimestamp, mailtoHref } from '../AdminUi';
import { ContactTriageControls } from './ContactTriageControls';
import { contactHref, contactParams } from './contact-view';

const FILTER_LABELS: Record<AdminContactFilter, string> = { open: 'Open', handled: 'Handled', all: 'All' };

function ContactMessageCard({ message }: { message: AdminContactMessage }) {
  return (
    <Surface variant="card" padding="md">
      {/*
        A native <details> keeps the queue scannable without shipping
        a client component: the body is the whole point of the record,
        but forty expanded enquiries are unreadable at a glance.
      */}
      <details className="group">
        <summary className="ui-focus-ring flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-lg">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Text as="span" variant="label">{message.subject || 'No subject'}</Text>
              {message.handledAt ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#5ee9a4]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                  Handled
                </span>
              ) : null}
            </div>
            <Text variant="caption" className="mt-0.5 block">
              {message.name} · {formatRelative(message.createdAt)}
            </Text>
          </div>
          <a
            href={mailtoHref(message.email, `Re: ${message.subject}`)}
            className="ui-button ui-button-secondary ui-focus-ring shrink-0"
          >
            <Mail className="h-4 w-4" aria-hidden />
            Reply
          </a>
        </summary>

        <div className="mt-3 border-t border-[var(--ui-border-subtle)] pt-3">
          <Text variant="bodySm" className="whitespace-pre-wrap text-[var(--ui-text-secondary)]">
            {message.message || 'No message body recorded.'}
          </Text>
          <Text variant="caption" className="mt-3 block font-mono">
            {message.email} · {formatTimestamp(message.createdAt)}
          </Text>

          {message.handledAt ? (
            <Text variant="caption" className="mt-2 block">
              Handled {formatTimestamp(message.handledAt)}
              {message.handledNote ? ` — ${message.handledNote}` : ''}
            </Text>
          ) : null}

          <ContactTriageControls messageId={message.id} isHandled={Boolean(message.handledAt)} />
        </div>
      </details>
    </Surface>
  );
}

/**
 * The contact form's messages. The Support page is read again every 15 seconds
 * while it is open: a card is kept by its message's id, so an enquiry being
 * read stays open, with the note being typed in it, when another comes in.
 */
export function ContactQueue({
  page,
  filter,
  otherParams,
}: {
  page: AdminContactPage;
  filter: AdminContactFilter;
  /** The rest of the page's address, kept in this queue's links. */
  otherParams: Record<string, string>;
}) {
  return (
    <section id="contact" className="mt-8 scroll-mt-4">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-3">
        <Text as="h2" variant="cardTitle">From the contact form</Text>
        <ChoiceLinks
          label="Which messages"
          choices={ADMIN_CONTACT_FILTERS.map((option) => ({
            href: contactHref({ filter: option, offset: 0 }, otherParams),
            label: FILTER_LABELS[option],
            current: option === filter,
          }))}
        />
      </div>
      <Text variant="bodySm" className="mb-3">Messages from the contact page, answered by email.</Text>

      {page.messages.length === 0 ? (
        <EmptyState
          message={filter === 'open'
            ? 'No open enquiries — the queue is clear.'
            : 'No contact messages match this filter.'}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {page.messages.map((message) => <ContactMessageCard key={message.id} message={message} />)}
        </div>
      )}

      <Pagination
        basePath="/admin/support"
        offsetParam="contact"
        otherParams={{ ...otherParams, ...contactParams({ filter, offset: 0 }) }}
        hash="#contact"
        offset={page.offset}
        pageSize={CONTACT_PAGE_SIZE}
        total={page.total}
        noun="messages"
      />
    </section>
  );
}

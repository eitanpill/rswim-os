'use client';

import type { InputHTMLAttributes } from 'react';

/** A date box that shows the picked day at once (submits its form), so no "show" button is needed. */
export function AutoDateInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <input
      {...props}
      type="date"
      onChange={(e) => {
        if (e.currentTarget.value) e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}

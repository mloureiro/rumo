import { Textarea } from '@mantine/core';
import type { ReactNode, Ref } from 'react';

export function PromptField(props: {
  readonly ref: Ref<HTMLTextAreaElement>;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  return (
    <Textarea
      ref={props.ref}
      label="Prompt"
      classNames={{ root: 'rumo-prompt', label: 'rumo-new-task-hidden-label' }}
      autosize
      minRows={6}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
      placeholder="What should the agent do?"
      data-autofocus
    />
  );
}

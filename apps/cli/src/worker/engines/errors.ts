import { CliError } from '../../errors.js';

export class ProgramMissingError extends CliError {
  readonly note: (machine: string) => string;

  constructor(note: (machine: string) => string) {
    super(note('this machine'));
    this.note = note;
  }
}

declare const __GCC_DEMO_MODE__: boolean | undefined;

export const IS_DEMO_MODE: boolean =
  typeof __GCC_DEMO_MODE__ !== 'undefined' && __GCC_DEMO_MODE__ === true;

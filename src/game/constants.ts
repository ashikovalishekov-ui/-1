export const TABLE_LENGTH = 2.74;
export const TABLE_WIDTH = 1.525;
export const HALF_LENGTH = TABLE_LENGTH / 2; // 1.37m
export const HALF_WIDTH = TABLE_WIDTH / 2; // 0.7625m
export const TABLE_Y = 0.76;
export const TABLE_THICKNESS = 0.05;

export const NET_HEIGHT = 0.1525;
export const NET_TOP_Y = TABLE_Y + NET_HEIGHT; // 0.9125m
export const NET_HALF_WIDTH = HALF_WIDTH + 0.1525; // 0.915m

export const BALL_RADIUS = 0.022;
export const PADDLE_RADIUS = 0.105;
export const PADDLE_HIT_THICKNESS = 0.065;

export const GRAVITY = -9.81;
export const AIR_DRAG = 0.12;
export const TABLE_RESTITUTION = 0.86;
export const FLOOR_RESTITUTION = 0.55;

export const SERVE_TOSS_DURATION = 0.22;
export const POINT_PAUSE_DURATION = 1.45;

// Host plays on +Z side, Guest plays on -Z side
export const HOST_PADDLE_Z = HALF_LENGTH + 0.28; // +1.65m
export const GUEST_PADDLE_Z = -(HALF_LENGTH + 0.28); // -1.65m
export const PADDLE_MIN_Y = TABLE_Y - 0.05;
export const PADDLE_MAX_Y = TABLE_Y + 0.65;
export const PADDLE_MAX_X = HALF_WIDTH + 0.55;

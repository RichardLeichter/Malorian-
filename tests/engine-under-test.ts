// Ponte de teste: reexporta o motor e o fator de chão do pathfinding
// com nome estável para os testes.
export * from "../src/game/engine";
export { groundFactor as groundFactorSafe } from "../src/game/pathfinding";

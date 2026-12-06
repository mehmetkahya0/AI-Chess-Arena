import { Chessboard } from 'react-chessboard';
import { kingSquare } from '../lib/format';

interface Props {
  fen: string;
  orientation: 'white' | 'black';
  lastMove?: { from: string; to: string };
  inCheck?: boolean;
  turn?: 'white' | 'black';
  onMove?: (uci: string) => void; // enables dragging (human turns only)
}

export function Board({ fen, orientation, lastMove, inCheck, turn, onMove }: Props) {
  const styles: Record<string, React.CSSProperties> = {};
  if (lastMove) {
    styles[lastMove.from] = { background: 'rgba(200,164,92,0.28)' };
    styles[lastMove.to] = { background: 'rgba(200,164,92,0.45)' };
  }
  if (inCheck && turn) {
    const k = kingSquare(fen, turn);
    if (k) styles[k] = { background: 'radial-gradient(circle, rgba(208,113,106,0.85) 0%, rgba(208,113,106,0.35) 55%, transparent 75%)' };
  }
  return (
    <div className="aspect-square w-full select-none overflow-hidden rounded-md border border-line-strong">
      <Chessboard
        options={{
          position: fen,
          boardOrientation: orientation,
          squareStyles: styles,
          lightSquareStyle: { backgroundColor: '#c9c5bb' },
          darkSquareStyle: { backgroundColor: '#6c7881' },
          animationDurationInMs: 220,
          allowDragging: !!onMove,
          allowDrawingArrows: false,
          boardStyle: { borderRadius: 0 },
          onPieceDrop: ({ piece, sourceSquare, targetSquare }) => {
            if (!onMove || !targetSquare) return false;
            const pawn = piece.pieceType?.endsWith('P');
            const promo = pawn && (targetSquare.endsWith('8') || targetSquare.endsWith('1')) ? 'q' : '';
            onMove(sourceSquare + targetSquare + promo);
            return false; // the connector is authoritative: the board only moves when the match state updates
          },
        }}
      />
    </div>
  );
}

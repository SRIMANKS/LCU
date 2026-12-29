// Shared force layout for both graph views.
function createGraphLayout(visibleNodes, visibleEdges, physics) {
  const groups = Object.create(null);
  const nodes = visibleNodes.map((node) => {
    const simNode = { ...node, x: node._sx, y: node._sy };
    const cid = String(node.community);
    if (!groups[cid]) groups[cid] = { members: [] };
    groups[cid].members.push(simNode);
    return simNode;
  });
  const clusters = Object.values(groups);
  const hasCachedPositions = nodes.every(
    (node) => Number.isFinite(node.x) && Number.isFinite(node.y),
  );

  if (!hasCachedPositions) {
    // Use the original horizontal spawn and random offsets. The community
    // forces bring every cluster, including singletons, into the final layout.
    clusters.forEach((cluster, index) => {
      cluster.x = (index - (clusters.length - 1) / 2) * physics.spreadX;
      cluster.y = (Math.random() - 0.5) * physics.spreadY;
    });
    for (const node of nodes) {
      const cluster = groups[String(node.community)];
      if (!Number.isFinite(node.x)) {
        node.x = cluster.x + (Math.random() - 0.5) * physics.intraSpread;
      }
      if (!Number.isFinite(node.y)) {
        node.y = cluster.y + (Math.random() - 0.5) * physics.intraSpread;
      }
    }
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const links = visibleEdges.map((edge) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    return { source, target, _inter: String(source.community) !== String(target.community) };
  });

  // Reuse numeric buffers and index communities directly. This keeps the
  // original pairwise force law while avoiding object lookups and allocation
  // in the hottest part of every tick.
  const count = clusters.length;
  const centX = new Float64Array(count);
  const centY = new Float64Array(count);
  const forceX = new Float64Array(count);
  const forceY = new Float64Array(count);

  function forceCommunityLayout(alpha) {
    for (let i = 0; i < count; i++) {
      const members = clusters[i].members;
      let x = 0;
      let y = 0;
      for (const node of members) {
        x += node.x;
        y += node.y;
      }
      centX[i] = x / members.length;
      centY[i] = y / members.length;
    }
    forceX.fill(0);
    forceY.fill(0);

    const attraction = physics.attractStr * alpha;
    const repulsion = physics.repelStr * alpha;
    const threshold = physics.attractThresh;
    const repulsionLimit = physics.repelMaxD;

    for (let i = 0; i < count; i++) {
      const x = centX[i];
      const y = centY[i];
      let fx = forceX[i];
      let fy = forceY[i];
      for (let j = i + 1; j < count; j++) {
        const dx = centX[j] - x;
        const dy = centY[j] - y;
        const distance = Math.sqrt(dx * dx + dy * dy) || 1;
        let strength;
        if (distance < threshold) {
          // Bound the impulse when two centroids nearly coincide.
          const d = Math.max(5, Math.min(distance, repulsionLimit));
          strength = -repulsion / (d * d * distance);
        } else {
          strength = attraction * (distance - threshold) / distance;
        }
        const pushX = dx * strength;
        const pushY = dy * strength;
        fx += pushX;
        fy += pushY;
        forceX[j] -= pushX;
        forceY[j] -= pushY;
      }
      forceX[i] = fx;
      forceY[i] = fy;
    }

    const cohesion = physics.cohesionStr * alpha;
    for (let i = 0; i < count; i++) {
      for (const node of clusters[i].members) {
        node.vx += forceX[i];
        node.vy += forceY[i];
        const dx = centX[i] - node.x;
        const dy = centY[i] - node.y;
        const distance = Math.sqrt(dx * dx + dy * dy) || 1;
        if (distance > physics.cohesionThresh) {
          const pull = (distance - physics.cohesionThresh) * cohesion / distance;
          node.vx += dx * pull;
          node.vy += dy * pull;
        }
      }
    }
  }

  const simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links)
      .distance((link) => link._inter ? physics.linkDistInter : 65)
      .strength((link) => link._inter ? physics.linkStrInter : 0.3))
    .force("charge", d3.forceManyBody().strength(physics.chargeStr).distanceMax(280))
    .force("center", d3.forceCenter(0, 0).strength(0.01))
    .force("collide", d3.forceCollide((node) => node._r + physics.collidePad).strength(0.85))
    .force("community", forceCommunityLayout)
    .alpha(hasCachedPositions ? 0.35 : 1)
    .alphaDecay(0.014)
    .velocityDecay(0.4);

  return { nodes, links, simulation, hasCachedPositions };
}

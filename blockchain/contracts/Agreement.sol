// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import { SchemaResolver } from "eas-contracts/resolver/SchemaResolver.sol";
import { IEAS, Attestation } from "eas-contracts/IEAS.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// Agreements on EVM: the Solana `agreement` program's lifecycle in Solidity
/// (blockchain/solana/programs/agreement/README.md is the reference; docs/blockchain-flows.md has the
/// EVM decisions). One entry per sponsor and agreement CID, an escrow in the native token from the
/// sponsor, an optional contribution target in an ERC-20 that anyone may contribute to, and a lens of
/// 0-8 member addresses with a threshold. A lens member confirms by attesting AgreementDecision-v1
/// through EAS; this contract is that schema's resolver, so the member's one attestation transaction
/// records the confirmation and, once every condition holds, executes the agreement.
///
/// create -> fund (the sponsor) / contribute (anyone) -> lens confirmations through EAS -> execute;
/// or cancel (the sponsor, while no decision is recorded) or expire (anyone, after the deadline).
/// Every terminal state moves the escrow exactly once: to `payout` when Executed, back to the sponsor
/// otherwise. Contributions go to the sponsor at execution and back to each contributor (pulled with
/// `refundContribution`) after a cancel or expiry. The lens never refuses: it attests only a satisfied
/// decision, so an agreement whose conditions are not met by its deadline expires.
contract Agreement is SchemaResolver {
    using SafeERC20 for IERC20;

    uint8 public constant STATUS_ACTIVE = 0;
    uint8 public constant STATUS_EXECUTED = 1;
    uint8 public constant STATUS_CANCELLED = 2;
    uint8 public constant STATUS_EXPIRED = 3;
    uint8 public constant DECISION_PENDING = 0;
    uint8 public constant DECISION_SATISFIED = 1;
    uint8 public constant MAX_LENS = 8;

    /// AgreementDecision-v1 on EAS (backend/oracle/lens-schemas.js). The schema is registered with this
    /// contract as resolver and not revocable, so its uid follows from this contract's address.
    string public constant DECISION_SCHEMA =
        "string agreementCid,address sponsor,string decision,string evidenceRef,uint64 sourceObservedAt";

    struct Record {
        address sponsor;            // created it; the only key that may fund or cancel; receives refunds and contributions
        address payable payout;     // receives the whole escrow at execution
        uint64 deadline;            // unix seconds, in the future at create
        uint64 createdAt;
        uint256 requiredWei;        // escrow execution needs (0: none)
        uint256 escrowWei;          // what fund brought in, not yet paid out or refunded
        uint8 status;
        uint8 decision;
        bool openGround;            // the land includes open ground; recorded for readers, no effect here
        uint8 lensThreshold;        // distinct members that must confirm: 1..lens count, 0 with no lens
        uint8 lensConfirmed;        // bit i set once lenses[i] has confirmed
        uint64 decisionAttestedAt;  // chain time the decision became Satisfied
        uint64 decisionObservedAt;  // sourceObservedAt of the confirmation that completed the lens
        bytes32 decisionAttestation; // that confirmation's EAS uid
        uint64 executedAt;
        address fundingToken;       // ERC-20 of the contribution target (zero with none)
        uint256 requiredFunding;    // contributions needed, in token base units (0: no target)
        uint256 contributed;        // contributions held, less refunds; once Executed, what was released to the sponsor
        bool fundingMet;            // contributions reached the target (stays met: no refunds while Active)
        uint64 fundingMetAt;
        bytes32 planCidHash;        // sha256 of the plan CID named at create (the sponsor's claim), as on Solana
        string cid;
        address[] lenses;
    }

    bytes32 public immutable decisionSchema;

    mapping(bytes32 => Record) private _agreements; // keyOf(sponsor, cid)
    bytes32[] private _keys;
    mapping(bytes32 => bytes32[]) private _byPlan;   // planCidHash => keys
    mapping(bytes32 => mapping(address => uint256)) public contributionOf; // key => contributor => amount held
    mapping(bytes32 => uint256) public contributorCount; // key => wallets that have contributed (refunds do not lower it)

    event AgreementCreated(bytes32 indexed key, address indexed sponsor, bytes32 indexed planCidHash, string cid, string planCid, address[] lenses, uint8 lensThreshold, address payout, uint64 deadline, uint256 requiredWei, address fundingToken, uint256 requiredFunding, bool openGround, uint64 createdAt);
    event AgreementFunded(bytes32 indexed key, string cid, uint256 amountWei, uint256 escrowWei, uint64 fundedAt);
    event AgreementContributed(bytes32 indexed key, address indexed contributor, uint256 amount, uint256 contributed, uint64 contributedAt);
    event AgreementFundingConfirmed(bytes32 indexed key, string cid, address fundingToken, uint256 requiredFunding, uint256 contributed, bool satisfied, uint64 confirmedAt);
    event AgreementAttested(bytes32 indexed key, string cid, address indexed lens, bytes32 attestation, string evidenceRef, uint64 sourceObservedAt, uint8 confirmations, uint8 lensThreshold, bool satisfied, uint64 attestedAt);
    event AgreementExecuted(bytes32 indexed key, string cid, address payout, uint256 amountWei, uint256 contributionsReleased, bytes32 decisionAttestation, uint64 executedAt);
    event AgreementCancelled(bytes32 indexed key, string cid, uint256 refundedWei, uint64 cancelledAt);
    event AgreementExpired(bytes32 indexed key, string cid, uint256 refundedWei, uint64 expiredAt);
    event ContributionRefunded(bytes32 indexed key, address indexed contributor, uint256 amount);

    error InvalidCid();
    error InvalidLens();
    error NoLens();
    error InvalidFundingTarget();
    error InvalidPayout();
    error InvalidDeadline();
    error AgreementExists();
    error NoSuchAgreement();
    error NotSponsor();
    error NotActive();
    error DeadlinePassed();
    error DeadlineNotPassed();
    error ZeroAmount();
    error NoFundingTarget();
    error DecisionRecorded();
    error DecisionPending();
    error LensAlreadyConfirmed();
    error MemberAlreadyConfirmed(address member);
    error WrongLens(address attester);
    error WrongSchema(bytes32 schema);
    error WrongSponsor(address sponsor);
    error InvalidDecision(string decision);
    error ObservedInFuture(uint64 sourceObservedAt);
    error EscrowShort(uint256 escrowWei, uint256 requiredWei);
    error NothingToRefund();
    error PayoutFailed();
    error IndexOutOfRange(uint256 index);

    constructor(IEAS eas_) SchemaResolver(eas_) {
        decisionSchema = keccak256(abi.encodePacked(DECISION_SCHEMA, address(this), false));
    }

    function keyOf(address sponsor, string memory cid) public pure returns (bytes32) {
        return keccak256(abi.encode(sponsor, cid));
    }

    function planHashOf(string memory planCid) public pure returns (bytes32) {
        return sha256(bytes(planCid));
    }

    /// The sender's agreement for `cid`; any value sent is its first escrow.
    function create(
        string calldata cid,
        string calldata planCid,
        address[] calldata lenses,
        uint8 lensThreshold,
        uint64 deadline,
        bool openGround,
        uint256 requiredWei,
        address payable payout,
        address fundingToken,
        uint256 requiredFunding
    ) external payable returns (bytes32 key) {
        _checkCid(cid);
        _checkCid(planCid);
        _checkLens(lenses, lensThreshold, requiredFunding);
        if ((fundingToken == address(0)) != (requiredFunding == 0)) revert InvalidFundingTarget();
        if (payout == address(0) || payout == address(this)) revert InvalidPayout();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        key = keyOf(msg.sender, cid);
        Record storage a = _agreements[key];
        if (a.createdAt != 0) revert AgreementExists();
        a.sponsor = msg.sender;
        a.payout = payout;
        a.deadline = deadline;
        a.createdAt = uint64(block.timestamp);
        a.requiredWei = requiredWei;
        a.openGround = openGround;
        a.lensThreshold = lensThreshold;
        a.fundingToken = fundingToken;
        a.requiredFunding = requiredFunding;
        a.planCidHash = planHashOf(planCid);
        a.cid = cid;
        a.lenses = lenses;
        _keys.push(key);
        _byPlan[a.planCidHash].push(key);
        emit AgreementCreated(key, msg.sender, a.planCidHash, cid, planCid, lenses, lensThreshold, payout, deadline, requiredWei, fundingToken, requiredFunding, openGround, a.createdAt);
        if (msg.value > 0) _fund(key, a);
    }

    /// The sponsor adds to the escrow while the agreement is active and before its deadline.
    function fund(bytes32 key) external payable {
        Record storage a = _active(key);
        if (a.sponsor != msg.sender) revert NotSponsor();
        if (msg.value == 0) revert ZeroAmount();
        _fund(key, a);
    }

    /// Anyone contributes `amount` of the agreement's funding token (approved to this contract first).
    /// The target is confirmed in the contribution that reaches it; contributions cannot be refunded
    /// while the agreement is Active, so a met target stays met.
    function contribute(bytes32 key, uint256 amount) external {
        Record storage a = _active(key);
        if (a.requiredFunding == 0) revert NoFundingTarget();
        if (amount == 0) revert ZeroAmount();
        IERC20 token = IERC20(a.fundingToken);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        if (contributionOf[key][msg.sender] == 0) contributorCount[key] += 1;
        contributionOf[key][msg.sender] += received;
        a.contributed += received;
        emit AgreementContributed(key, msg.sender, received, a.contributed, uint64(block.timestamp));
        if (!a.fundingMet && a.contributed >= a.requiredFunding) {
            a.fundingMet = true;
            a.fundingMetAt = uint64(block.timestamp);
            bool satisfied = _satisfyIfReady(a, a.decisionAttestation, a.decisionObservedAt);
            emit AgreementFundingConfirmed(key, a.cid, a.fundingToken, a.requiredFunding, a.contributed, satisfied, a.fundingMetAt);
            if (satisfied) _tryExecute(key);
        }
    }

    /// Pays the whole escrow to `payout` and the contributions to the sponsor once the decision is
    /// satisfied and the escrow suffices. Permissionless.
    function execute(bytes32 key) external {
        Record storage a = _active(key);
        if (a.decision != DECISION_SATISFIED) revert DecisionPending();
        if (a.escrowWei < a.requiredWei) revert EscrowShort(a.escrowWei, a.requiredWei);
        _execute(key, a);
    }

    /// The payout of a satisfied agreement whose escrow suffices.
    function _execute(bytes32 key, Record storage a) private {
        uint256 amount = a.escrowWei;
        uint256 released = a.contributed;
        a.escrowWei = 0;
        // `contributed` stays as the amount released: Executed refunds nothing, so it is never paid twice.
        a.status = STATUS_EXECUTED;
        a.executedAt = uint64(block.timestamp);
        emit AgreementExecuted(key, a.cid, a.payout, amount, released, a.decisionAttestation, a.executedAt);
        _send(a.payout, amount);
        if (released > 0) IERC20(a.fundingToken).safeTransfer(a.sponsor, released);
    }

    /// The sponsor ends the agreement while no decision is recorded; the escrow goes back to it.
    function cancel(bytes32 key) external {
        Record storage a = _existing(key);
        if (a.sponsor != msg.sender) revert NotSponsor();
        if (a.status != STATUS_ACTIVE) revert NotActive();
        if (a.decision != DECISION_PENDING) revert DecisionRecorded();
        uint256 amount = a.escrowWei;
        a.escrowWei = 0;
        a.status = STATUS_CANCELLED;
        emit AgreementCancelled(key, a.cid, amount, uint64(block.timestamp));
        _send(payable(a.sponsor), amount);
    }

    /// Anyone ends an agreement whose deadline has passed; the escrow goes back to the sponsor.
    function expire(bytes32 key) external {
        Record storage a = _existing(key);
        if (a.status != STATUS_ACTIVE) revert NotActive();
        if (a.deadline > block.timestamp) revert DeadlineNotPassed();
        uint256 amount = a.escrowWei;
        a.escrowWei = 0;
        a.status = STATUS_EXPIRED;
        emit AgreementExpired(key, a.cid, amount, uint64(block.timestamp));
        _send(payable(a.sponsor), amount);
    }

    /// A contributor takes its contribution back after a cancel or expiry.
    function refundContribution(bytes32 key) external {
        Record storage a = _existing(key);
        if (a.status != STATUS_CANCELLED && a.status != STATUS_EXPIRED) revert NotActive();
        uint256 amount = contributionOf[key][msg.sender];
        if (amount == 0) revert NothingToRefund();
        contributionOf[key][msg.sender] = 0;
        a.contributed -= amount;
        emit ContributionRefunded(key, msg.sender, amount);
        IERC20(a.fundingToken).safeTransfer(msg.sender, amount);
    }

    // ---------------------------------------------------------------- EAS resolver

    /// A lens member's AgreementDecision-v1 attestation: counted once per member, and the one that
    /// completes the lens (with any target met) makes the decision Satisfied and executes when the
    /// escrow suffices. A revert here refuses the attestation itself.
    function onAttest(Attestation calldata att, uint256 value) internal override returns (bool) {
        if (value != 0) revert InsufficientValue();
        if (att.schema != decisionSchema) revert WrongSchema(att.schema);
        (string memory agreementCid, address sponsor, string memory decision, string memory evidenceRef, uint64 sourceObservedAt) =
            abi.decode(att.data, (string, address, string, string, uint64));
        bytes32 key = keyOf(sponsor, agreementCid);
        Record storage a = _agreements[key];
        if (a.createdAt == 0) revert WrongSponsor(sponsor);
        if (a.status != STATUS_ACTIVE) revert NotActive();
        if (a.deadline <= block.timestamp) revert DeadlinePassed();
        if (a.decision != DECISION_PENDING) revert DecisionRecorded();
        if (a.lensThreshold == 0 || _confirmations(a.lensConfirmed) >= a.lensThreshold) revert LensAlreadyConfirmed();
        if (keccak256(bytes(decision)) != keccak256("satisfied")) revert InvalidDecision(decision);
        if (sourceObservedAt > block.timestamp) revert ObservedInFuture(sourceObservedAt);
        uint8 bit = _memberBit(a, att.attester);
        if (a.lensConfirmed & bit != 0) revert MemberAlreadyConfirmed(att.attester);
        a.lensConfirmed |= bit;
        uint8 confirmations = _confirmations(a.lensConfirmed);
        bool satisfied = false;
        if (confirmations == a.lensThreshold) {
            a.decisionAttestation = att.uid;
            a.decisionObservedAt = sourceObservedAt;
            satisfied = _satisfyIfReady(a, att.uid, sourceObservedAt);
        }
        emit AgreementAttested(key, a.cid, att.attester, att.uid, evidenceRef, sourceObservedAt, confirmations, a.lensThreshold, satisfied, uint64(block.timestamp));
        if (satisfied) _tryExecute(key);
        return true;
    }

    /// The schema is registered as not revocable; a recorded confirmation is final.
    function onRevoke(Attestation calldata, uint256) internal pure override returns (bool) {
        return false;
    }

    // ---------------------------------------------------------------- readers

    function exists(bytes32 key) external view returns (bool) {
        return _agreements[key].createdAt != 0;
    }

    function get(bytes32 key) external view returns (Record memory) {
        return _existing(key);
    }

    function count() external view returns (uint256) {
        return _keys.length;
    }

    function at(uint256 index) external view returns (bytes32 key, Record memory record) {
        if (index >= _keys.length) revert IndexOutOfRange(index);
        key = _keys[index];
        record = _agreements[key];
    }

    /// `limit` agreements from `offset` in creation order, fewer at the end.
    function agreements(uint256 offset, uint256 limit) external view returns (bytes32[] memory keys, Record[] memory records) {
        return _page(_keys, offset, limit);
    }

    /// The agreements whose sponsor named `planCidHash` (sha256 of the plan CID), in creation order.
    function agreementsForPlan(bytes32 planCidHash, uint256 offset, uint256 limit) external view returns (bytes32[] memory keys, Record[] memory records) {
        return _page(_byPlan[planCidHash], offset, limit);
    }

    function countForPlan(bytes32 planCidHash) external view returns (uint256) {
        return _byPlan[planCidHash].length;
    }

    // ---------------------------------------------------------------- internals

    function _page(bytes32[] storage list, uint256 offset, uint256 limit) private view returns (bytes32[] memory keys, Record[] memory records) {
        uint256 end = offset + limit;
        if (end > list.length) end = list.length;
        uint256 size = end > offset ? end - offset : 0;
        keys = new bytes32[](size);
        records = new Record[](size);
        for (uint256 i = 0; i < size; i++) {
            keys[i] = list[offset + i];
            records[i] = _agreements[keys[i]];
        }
    }

    function _existing(bytes32 key) private view returns (Record storage a) {
        a = _agreements[key];
        if (a.createdAt == 0) revert NoSuchAgreement();
    }

    function _active(bytes32 key) private view returns (Record storage a) {
        a = _existing(key);
        if (a.status != STATUS_ACTIVE) revert NotActive();
        if (a.deadline <= block.timestamp) revert DeadlinePassed();
    }

    /// Satisfied once the lens (if any) has reached its threshold and the target (if any) is met.
    function _satisfyIfReady(Record storage a, bytes32 evidence, uint64 observedAt) private returns (bool) {
        bool lensMet = a.lensThreshold == 0 || _confirmations(a.lensConfirmed) >= a.lensThreshold;
        bool fundingMet = a.requiredFunding == 0 || a.fundingMet;
        if (!lensMet || !fundingMet) return false;
        a.decision = DECISION_SATISFIED;
        a.decisionAttestedAt = uint64(block.timestamp);
        a.decisionAttestation = evidence;
        a.decisionObservedAt = observedAt;
        return true;
    }

    /// Executes in the transaction that satisfied the agreement when the escrow already suffices;
    /// otherwise it waits for `fund` and `execute`. Not wrapped in try/catch: a wallet's gas estimate
    /// would then pick a limit at which the inner payout runs out of gas and is silently skipped. A
    /// payout that cannot receive therefore refuses the final confirmation (or contribution), and the
    /// agreement stays pending until the sponsor cancels it or it expires, as the Solana program's
    /// bundled attest+execute does.
    function _tryExecute(bytes32 key) private {
        Record storage a = _agreements[key];
        if (a.escrowWei >= a.requiredWei) _execute(key, a);
    }

    function _memberBit(Record storage a, address member) private view returns (uint8) {
        for (uint256 i = 0; i < a.lenses.length; i++) {
            if (a.lenses[i] == member) return uint8(1 << i);
        }
        revert WrongLens(member);
    }

    function _confirmations(uint8 bits) private pure returns (uint8 n) {
        while (bits != 0) {
            n += bits & 1;
            bits >>= 1;
        }
    }

    function _checkLens(address[] calldata lenses, uint8 threshold, uint256 requiredFunding) private pure {
        if (lenses.length > MAX_LENS) revert InvalidLens();
        if (lenses.length == 0) {
            if (threshold != 0 || requiredFunding == 0) revert NoLens();
            return;
        }
        if (threshold == 0 || threshold > lenses.length) revert InvalidLens();
        for (uint256 i = 0; i < lenses.length; i++) {
            if (lenses[i] == address(0)) revert InvalidLens();
            for (uint256 j = 0; j < i; j++) {
                if (lenses[j] == lenses[i]) revert InvalidLens();
            }
        }
    }

    /// 1-64 ASCII letters and digits, as the Solana program accepts.
    function _checkCid(string calldata cid) private pure {
        bytes calldata b = bytes(cid);
        if (b.length == 0 || b.length > 64) revert InvalidCid();
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
            if (!ok) revert InvalidCid();
        }
    }

    function _fund(bytes32 key, Record storage a) private {
        a.escrowWei += msg.value;
        emit AgreementFunded(key, a.cid, msg.value, a.escrowWei, uint64(block.timestamp));
    }

    function _send(address payable to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok, ) = to.call{ value: amount }("");
        if (!ok) revert PayoutFailed();
    }
}

// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Forge tests for the EVM Agreement contract against the real EAS and SchemaRegistry: lens sets with
// a threshold confirming through the resolver, contribution targets, escrow, cancel/expire refunds,
// payouts that cannot receive, and the plan index.

import { EAS } from "eas-contracts/EAS.sol";
import { SchemaRegistry } from "eas-contracts/SchemaRegistry.sol";
import { ISchemaRegistry } from "eas-contracts/ISchemaRegistry.sol";
import { ISchemaResolver } from "eas-contracts/resolver/ISchemaResolver.sol";
import { IEAS, AttestationRequest, AttestationRequestData } from "eas-contracts/IEAS.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { Agreement } from "../contracts/Agreement.sol";

interface Vm {
    function expectRevert(bytes calldata) external;
    function expectRevert(bytes4) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function deal(address, uint256) external;
    function warp(uint256) external;
}

contract TestToken is ERC20 {
    constructor() ERC20("Test USD", "TUSD") {}
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function decimals() public pure override returns (uint8) { return 6; }
}

contract RefusesEther {
    receive() external payable { revert("no"); }
}

contract AgreementTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function makeAddr(string memory name) internal pure returns (address) {
        return address(uint160(uint256(keccak256(bytes(name)))));
    }
    function assertEq(uint256 a, uint256 b) internal pure { require(a == b, "not equal (uint)"); }
    function assertEq(bytes32 a, bytes32 b) internal pure { require(a == b, "not equal (bytes32)"); }
    function assertEq(address a, address b) internal pure { require(a == b, "not equal (address)"); }
    function assertTrue(bool a) internal pure { require(a, "not true"); }

    SchemaRegistry registry;
    EAS eas;
    Agreement agreement;
    TestToken token;
    bytes32 schema;

    address sponsor = makeAddr("sponsor");
    address payable payout = payable(makeAddr("payout"));
    address lensA = makeAddr("lensA");
    address lensB = makeAddr("lensB");
    address lensC = makeAddr("lensC");
    address stranger = makeAddr("stranger");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    string constant CID = "bafkreiagreement0000000000000000000000000000000000000000001";
    string constant PLAN = "bafkreiplan00000000000000000000000000000000000000000000001";

    function setUp() public {
        vm.warp(1_800_000_000);
        registry = new SchemaRegistry();
        eas = new EAS(ISchemaRegistry(address(registry)));
        agreement = new Agreement(IEAS(address(eas)));
        schema = registry.register(agreement.DECISION_SCHEMA(), ISchemaResolver(address(agreement)), false);
        token = new TestToken();
        vm.deal(sponsor, 100 ether);
        token.mint(alice, 1_000e6);
        token.mint(bob, 1_000e6);
    }

    function _lenses1() internal view returns (address[] memory l) {
        l = new address[](1);
        l[0] = lensA;
    }

    function _lenses3() internal view returns (address[] memory l) {
        l = new address[](3);
        l[0] = lensA; l[1] = lensB; l[2] = lensC;
    }

    function _create(address[] memory lenses, uint8 threshold, uint256 value, uint256 requiredWei, address fundingToken, uint256 requiredFunding) internal returns (bytes32) {
        vm.prank(sponsor);
        return agreement.create{ value: value }(CID, PLAN, lenses, threshold, uint64(block.timestamp + 7 days), false, requiredWei, payout, fundingToken, requiredFunding);
    }

    function _confirm(address member, address sponsorField, string memory decision, uint64 observedAt) internal returns (bytes32) {
        vm.prank(member);
        return eas.attest(AttestationRequest({
            schema: schema,
            data: AttestationRequestData({
                recipient: address(0),
                expirationTime: 0,
                revocable: false,
                refUID: bytes32(0),
                data: abi.encode(CID, sponsorField, decision, "sha256:00", observedAt),
                value: 0
            })
        }));
    }

    function _confirm(address member) internal returns (bytes32) {
        return _confirm(member, sponsor, "satisfied", uint64(block.timestamp - 60));
    }

    function test_schemaUidFollowsFromTheContract() public view {
        assertEq(schema, agreement.decisionSchema());
    }

    function test_oneLensMemberConfirmsAndTheAgreementExecutes() public {
        bytes32 key = _create(_lenses1(), 1, 1 ether, 1 ether, address(0), 0);
        bytes32 uid = _confirm(lensA);
        Agreement.Record memory a = agreement.get(key);
        assertEq(a.status, agreement.STATUS_EXECUTED());
        assertEq(a.decision, agreement.DECISION_SATISFIED());
        assertEq(a.decisionAttestation, uid);
        assertEq(payout.balance, 1 ether);
        assertEq(address(agreement).balance, 0);
    }

    function test_thresholdCountsDistinctMembers() public {
        bytes32 key = _create(_lenses3(), 2, 1 ether, 0, address(0), 0);
        _confirm(lensB);
        assertEq(agreement.get(key).decision, agreement.DECISION_PENDING());
        assertEq(agreement.get(key).lensConfirmed, 2);
        vm.expectRevert(abi.encodeWithSelector(Agreement.MemberAlreadyConfirmed.selector, lensB));
        _confirm(lensB);
        vm.expectRevert(abi.encodeWithSelector(Agreement.WrongLens.selector, stranger));
        _confirm(stranger);
        bytes32 uid = _confirm(lensC);
        Agreement.Record memory a = agreement.get(key);
        assertEq(a.status, agreement.STATUS_EXECUTED());
        assertEq(a.decisionAttestation, uid);
        vm.expectRevert(Agreement.NotActive.selector);
        _confirm(lensA);
    }

    function test_satisfiedWithShortEscrowWaitsForFunding() public {
        bytes32 key = _create(_lenses1(), 1, 0.5 ether, 1 ether, address(0), 0);
        _confirm(lensA);
        Agreement.Record memory a = agreement.get(key);
        assertEq(a.decision, agreement.DECISION_SATISFIED());
        assertEq(a.status, agreement.STATUS_ACTIVE());
        vm.expectRevert(abi.encodeWithSelector(Agreement.EscrowShort.selector, 0.5 ether, 1 ether));
        agreement.execute(key);
        vm.prank(sponsor);
        agreement.fund{ value: 0.5 ether }(key);
        vm.prank(stranger);
        agreement.execute(key);
        assertEq(payout.balance, 1 ether);
        vm.prank(sponsor);
        vm.expectRevert(Agreement.NotActive.selector);
        agreement.cancel(key);
    }

    function test_contributionTargetAndLensBothSettle() public {
        bytes32 key = _create(_lenses1(), 1, 1 ether, 0, address(token), 100e6);
        _confirm(lensA);
        assertEq(agreement.get(key).decision, agreement.DECISION_PENDING());
        vm.startPrank(alice);
        token.approve(address(agreement), 60e6);
        agreement.contribute(key, 60e6);
        vm.stopPrank();
        vm.startPrank(alice);
        token.approve(address(agreement), 10e6);
        agreement.contribute(key, 10e6);
        vm.stopPrank();
        assertEq(agreement.contributorCount(key), 1);
        vm.startPrank(bob);
        token.approve(address(agreement), 50e6);
        agreement.contribute(key, 50e6);
        vm.stopPrank();
        assertEq(agreement.contributorCount(key), 2);
        Agreement.Record memory a = agreement.get(key);
        assertTrue(a.fundingMet);
        assertEq(a.status, agreement.STATUS_EXECUTED());
        assertEq(token.balanceOf(sponsor), 120e6);
        assertEq(a.contributed, 120e6);
        assertEq(token.balanceOf(address(agreement)), 0);
        vm.prank(alice);
        vm.expectRevert(Agreement.NotActive.selector);
        agreement.refundContribution(key);
        assertEq(payout.balance, 1 ether);
    }

    function test_targetWithoutLensExecutesOnTheContributionThatMeetsIt() public {
        bytes32 key = _create(new address[](0), 0, 0, 0, address(token), 100e6);
        vm.startPrank(alice);
        token.approve(address(agreement), 100e6);
        agreement.contribute(key, 100e6);
        vm.stopPrank();
        assertEq(agreement.get(key).status, agreement.STATUS_EXECUTED());
        assertEq(token.balanceOf(sponsor), 100e6);
    }

    function test_cancelRefundsEscrowAndContributions() public {
        bytes32 key = _create(_lenses3(), 2, 2 ether, 0, address(token), 100e6);
        _confirm(lensA); // one of two: no decision yet, so cancel is allowed
        vm.startPrank(alice);
        token.approve(address(agreement), 40e6);
        agreement.contribute(key, 40e6);
        vm.stopPrank();
        uint256 before = sponsor.balance;
        vm.prank(stranger);
        vm.expectRevert(Agreement.NotSponsor.selector);
        agreement.cancel(key);
        vm.prank(sponsor);
        agreement.cancel(key);
        assertEq(sponsor.balance, before + 2 ether);
        vm.prank(alice);
        agreement.refundContribution(key);
        assertEq(token.balanceOf(alice), 1_000e6);
        vm.prank(alice);
        vm.expectRevert(Agreement.NothingToRefund.selector);
        agreement.refundContribution(key);
    }

    function test_cancelRefusedOnceTheDecisionIsRecorded() public {
        bytes32 key = _create(_lenses1(), 1, 0, 1 ether, address(0), 0);
        _confirm(lensA);
        vm.prank(sponsor);
        vm.expectRevert(Agreement.DecisionRecorded.selector);
        agreement.cancel(key);
    }

    function test_expiryAfterTheDeadline() public {
        bytes32 key = _create(_lenses1(), 1, 1 ether, 0, address(token), 10e6);
        vm.startPrank(alice);
        token.approve(address(agreement), 5e6);
        agreement.contribute(key, 5e6);
        vm.stopPrank();
        vm.expectRevert(Agreement.DeadlineNotPassed.selector);
        agreement.expire(key);
        vm.warp(block.timestamp + 8 days);
        vm.expectRevert(Agreement.DeadlinePassed.selector);
        _confirm(lensA);
        vm.prank(alice);
        vm.expectRevert(Agreement.DeadlinePassed.selector);
        agreement.contribute(key, 1);
        uint256 before = sponsor.balance;
        vm.prank(stranger);
        agreement.expire(key);
        assertEq(sponsor.balance, before + 1 ether);
        assertEq(agreement.get(key).status, agreement.STATUS_EXPIRED());
        vm.prank(alice);
        agreement.refundContribution(key);
        assertEq(token.balanceOf(alice), 1_000e6);
    }

    function test_attestationsThatDoNotMatchAreRefused() public {
        _create(_lenses1(), 1, 0, 1 ether, address(0), 0);
        vm.expectRevert(abi.encodeWithSelector(Agreement.WrongSponsor.selector, stranger));
        _confirm(lensA, stranger, "satisfied", uint64(block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(Agreement.InvalidDecision.selector, "refused"));
        _confirm(lensA, sponsor, "refused", uint64(block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(Agreement.ObservedInFuture.selector, uint64(block.timestamp + 1)));
        _confirm(lensA, sponsor, "satisfied", uint64(block.timestamp + 1));
    }

    function test_anotherSchemaNamingThisResolverIsRefused() public {
        _create(_lenses1(), 1, 0, 0, address(0), 0);
        bytes32 other = registry.register("string agreementCid,address sponsor,string decision,string evidenceRef,uint64 sourceObservedAt,bool x", ISchemaResolver(address(agreement)), false);
        vm.prank(lensA);
        vm.expectRevert(abi.encodeWithSelector(Agreement.WrongSchema.selector, other));
        eas.attest(AttestationRequest({
            schema: other,
            data: AttestationRequestData({ recipient: address(0), expirationTime: 0, revocable: false, refUID: bytes32(0), data: abi.encode(CID, sponsor, "satisfied", "", uint64(1)), value: 0 })
        }));
    }

    function test_aPayoutThatCannotReceiveRefusesTheFinalConfirmation() public {
        RefusesEther refuser = new RefusesEther();
        vm.prank(sponsor);
        bytes32 key = agreement.create{ value: 1 ether }(CID, PLAN, _lenses1(), 1, uint64(block.timestamp + 1 days), false, 0, payable(address(refuser)), address(0), 0);
        vm.expectRevert(Agreement.PayoutFailed.selector);
        _confirm(lensA);
        Agreement.Record memory a = agreement.get(key);
        assertEq(a.decision, agreement.DECISION_PENDING());
        assertEq(a.lensConfirmed, 0);
        uint256 before = sponsor.balance;
        vm.prank(sponsor);
        agreement.cancel(key);
        assertEq(sponsor.balance, before + 1 ether);
    }

    function test_createValidation() public {
        address[] memory none = new address[](0);
        address[] memory dup = new address[](2);
        dup[0] = lensA; dup[1] = lensA;
        address[] memory nine = new address[](9);
        for (uint256 i = 0; i < 9; i++) nine[i] = address(uint160(100 + i));
        uint64 later = uint64(block.timestamp + 1 days);
        vm.startPrank(sponsor);
        vm.expectRevert(Agreement.InvalidCid.selector);
        agreement.create("", PLAN, _lenses1(), 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidCid.selector);
        agreement.create("bafk/rei", PLAN, _lenses1(), 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidCid.selector);
        agreement.create(CID, "", _lenses1(), 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.NoLens.selector);
        agreement.create(CID, PLAN, none, 0, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidLens.selector);
        agreement.create(CID, PLAN, dup, 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidLens.selector);
        agreement.create(CID, PLAN, nine, 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidLens.selector);
        agreement.create(CID, PLAN, _lenses1(), 2, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.InvalidFundingTarget.selector);
        agreement.create(CID, PLAN, _lenses1(), 1, later, false, 0, payout, address(token), 0);
        vm.expectRevert(Agreement.InvalidPayout.selector);
        agreement.create(CID, PLAN, _lenses1(), 1, later, false, 0, payable(address(0)), address(0), 0);
        vm.expectRevert(Agreement.InvalidDeadline.selector);
        agreement.create(CID, PLAN, _lenses1(), 1, uint64(block.timestamp), false, 0, payout, address(0), 0);
        agreement.create(CID, PLAN, _lenses1(), 1, later, false, 0, payout, address(0), 0);
        vm.expectRevert(Agreement.AgreementExists.selector);
        agreement.create(CID, PLAN, _lenses1(), 1, later, false, 0, payout, address(0), 0);
        vm.stopPrank();
    }

    function test_theSponsorAloneFunds() public {
        bytes32 key = _create(_lenses1(), 1, 0, 0, address(0), 0);
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(Agreement.NotSponsor.selector);
        agreement.fund{ value: 1 ether }(key);
    }

    function test_agreementsOfAPlanAreListed() public {
        bytes32 key = _create(_lenses1(), 1, 0, 0, address(0), 0);
        vm.prank(stranger);
        bytes32 other = agreement.create("bafkreiother", PLAN, _lenses1(), 1, uint64(block.timestamp + 1 days), false, 0, payout, address(0), 0);
        bytes32 planHash = sha256(bytes(PLAN));
        assertEq(agreement.planHashOf(PLAN), planHash);
        assertEq(agreement.countForPlan(planHash), 2);
        (bytes32[] memory keys, Agreement.Record[] memory records) = agreement.agreementsForPlan(planHash, 0, 10);
        assertEq(keys.length, 2);
        assertEq(keys[0], key);
        assertEq(keys[1], other);
        assertEq(records[1].sponsor, stranger);
        assertEq(agreement.count(), 2);
    }
}

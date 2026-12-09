// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockUSDG {
    string public constant symbol = "USDG";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);
    function mint(address to, uint256 v) external { balanceOf[to] += v; emit Transfer(address(0), to, v); }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transfer(address to, uint256 v) external returns (bool) { return _move(msg.sender, to, v); }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        if (allowance[f][msg.sender] < v) return false;
        allowance[f][msg.sender] -= v; return _move(f, to, v);
    }
    function _move(address f, address to, uint256 v) internal returns (bool) {
        if (balanceOf[f] < v) return false;
        balanceOf[f] -= v; balanceOf[to] += v; emit Transfer(f, to, v); return true;
    }
}

/// A token whose transfer reverts (the guardian's best-effort loop must skip it).
contract BrokenToken {
    function balanceOf(address) external pure returns (uint256) { return 1; }
    function transfer(address, uint256) external pure returns (bool) { revert("no"); }
}

/// A cold address that refuses the chain's coin.
contract RefuseCoin { receive() external payable { revert("no coin"); } }

/// A payee whose receive() needs a lot of gas (the low-gas griefing case).
contract GasHungry {
    uint256 public n;
    receive() external payable { for (uint256 i; i < 400; ++i) n += i + 1; }
}

/// Deploys arbitrary runtime code (to fake a key-data contract that does not start with STOP).
contract CodeDeployer {
    event Deployed(address a);
    function deploy(bytes calldata runtime) external returns (address a) {
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"80600a3d393df3", runtime);
        assembly ("memory-safe") { a := create(0, add(init, 32), mload(init)) }
        require(a != address(0), "deploy failed");
        emit Deployed(a);
    }
}
